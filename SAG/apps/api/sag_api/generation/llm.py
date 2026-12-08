"""Unified LLM client for generation, streaming, and Agent tool calls.

Every configured provider uses the same LiteLLM boundary. Provider-specific
model routing and capability rules live in ``core.model_providers``; this
adapter only translates the normalized response into sag_agent events.
"""

from __future__ import annotations

import asyncio
import inspect
import json
import random
import time
from collections.abc import AsyncIterator, Mapping
from typing import Any

import httpx

from sag_agent import CancellationToken, ModelChunk, ModelRequest, Usage
from sag_agent import ToolCall as RuntimeToolCall
from sag_api.core.config import Settings
from sag_api.core.error_taxonomy import ErrorCode, ErrorLayer, ErrorStage
from sag_api.core.errors import (
    ApiError,
    ConfigurationError,
    ServiceUnavailableError,
    UpstreamError,
)
from sag_api.core.litellm_policy import (
    _with_json_object,
    apply_litellm_completion_policy,
    is_deepinfra_host_breaker_open,
    should_downgrade_json_schema,
    trip_deepinfra_host_breaker,
)
from sag_api.core.logging import get_logger
from sag_api.core.token_usage import extract_chat_usage, record_llm_usage

log = get_logger("generation")

Message = dict[str, Any]


async def _litellm_completion(**kwargs: Any) -> Any:
    """Import lazily so an unconfigured server can still start without provider work."""
    import litellm

    litellm.disable_aiohttp_transport = True
    return await litellm.acompletion(**kwargs)


def _attr(value: Any, name: str, default: Any = None) -> Any:
    if isinstance(value, dict):
        return value.get(name, default)
    return getattr(value, name, default)


def _classify_llm_error(e: Exception, *, stage: ErrorStage) -> ApiError:
    """把 LiteLLM 的裸异常拆分为带 layer/stage 的领域异常。

    历史上所有厂商错误都塌缩成一个 ``UpstreamError``，研发无法区分
    「超时/限流（可重试）」与「鉴权/请求非法（改配置才行）」。这里按
    LiteLLM 的异常类型名与 status_code 做粗分类，全部归到 LLM 层。
    """
    name = type(e).__name__
    status = getattr(e, "status_code", None)
    detail = f"{name}: {e}"
    # 超时 / 限流 / 服务暂不可用 —— 可安全重试
    _retryable_names = {
        "Timeout",
        "APITimeoutError",
        "RateLimitError",
        "ServiceUnavailableError",
        "InternalServerError",
    }
    if name in _retryable_names or status in {408, 429, 503}:
        return ServiceUnavailableError(
            f"模型调用暂时失败（{name}），请稍后重试：{e}",
            code=ErrorCode.LLM_UNAVAILABLE,
            layer=ErrorLayer.LLM,
            stage=stage,
        )
    # 鉴权失败 —— API key / 权限问题，需改配置
    if name in {"AuthenticationError", "PermissionDeniedError"} or status in {401, 403}:
        return ConfigurationError(
            f"模型鉴权失败（{name}），请检查 API Key 配置：{e}",
            code=ErrorCode.LLM_AUTH_ERROR,
            layer=ErrorLayer.LLM,
            stage=ErrorStage.CONFIG,
        )
    # 请求非法 / 上下文超限 —— 请求本身的问题
    if name in {"BadRequestError", "ContextWindowExceededError", "UnprocessableEntityError"} or status in {400, 422}:
        return UpstreamError(
            f"模型拒绝请求（{name}）：{e}",
            code=ErrorCode.LLM_BAD_REQUEST,
            layer=ErrorLayer.LLM,
            stage=stage,
        )
    # 其它一律归为通用生成失败
    return UpstreamError(f"生成失败：{detail}", layer=ErrorLayer.LLM, stage=stage)


_DEEPINFRA_BUSY_FALLBACK_CHAIN: dict[str, tuple[str, ...]] = {
    "deepseek-ai/deepseek-v4-flash": (
        "zai-org/GLM-4.7-Flash",
        "nvidia/NVIDIA-Nemotron-3.5-Lightning",
        "inclusionAI/Ling-3.0-flash-Fin",
    ),
    "deepseek-ai/deepseek-v4-flash-0731": (
        "deepseek-ai/DeepSeek-V4-Flash",
        "zai-org/GLM-4.7-Flash",
        "nvidia/NVIDIA-Nemotron-3.5-Lightning",
        "inclusionAI/Ling-3.0-flash-Fin",
    ),
    "deepseek-ai/deepseek-v4-pro-0731": (
        "deepseek-ai/DeepSeek-V4-Flash",
        "zai-org/GLM-4.7-Flash",
        "nvidia/NVIDIA-Nemotron-3.5-Lightning",
    ),
    "zai-org/glm-4.7-flash": (
        "deepseek-ai/DeepSeek-V4-Flash",
        "nvidia/NVIDIA-Nemotron-3.5-Lightning",
        "inclusionAI/Ling-3.0-flash-Fin",
    ),
}

_BUSY_BACKOFF_BASE_SECONDS = 0.4
_BUSY_BACKOFF_MAX_SECONDS = 3.0
_BUSY_PRIMARY_JITTER_RETRIES = 2


def _busy_backoff_delay(attempt: int) -> float:
    """Full-jitter exponential backoff per DeepInfra shared-capacity guidance."""
    cap = min(_BUSY_BACKOFF_MAX_SECONDS, _BUSY_BACKOFF_BASE_SECONDS * (2 ** max(0, attempt)))
    return random.uniform(cap * 0.4, cap)


def _fallback_models_for_busy_error(model: str, base_url: str | None) -> tuple[str, ...]:
    if not base_url or "deepinfra" not in base_url.casefold():
        return ()
    clean = model.strip()
    if clean.startswith("openai/"):
        clean = clean[len("openai/") :]
    return _DEEPINFRA_BUSY_FALLBACK_CHAIN.get(clean.casefold(), ())


def _is_busy_rate_limit_error(err: Exception) -> bool:
    name = type(err).__name__
    status = getattr(err, "status_code", None)
    msg = str(err).casefold()
    return (
        name
        in {
            "RateLimitError",
            "ServiceUnavailableError",
            "InternalServerError",
            "BadGatewayError",
            "APIConnectionError",
            "Timeout",
            "APITimeoutError",
            "ReadTimeout",
            "ConnectTimeout",
            "GatewayTimeoutError",
        }
        or status in {408, 429, 500, 502, 503, 504}
        or "model busy" in msg
        or "rate limit" in msg
        or "timed out" in msg
        or "readtimeout" in msg
        or "connection error" in msg
        or "connection reset" in msg
        or "server disconnected" in msg
        or "remoteprotocolerror" in msg
        or "incomplete chunked read" in msg
        or "peer closed" in msg
        or "could not contact dns" in msg
    )


def _is_host_or_transport_failure(err: Exception) -> bool:
    name_cf = type(err).__name__.casefold()
    status = getattr(err, "status_code", None)
    msg = str(err).casefold()
    return (
        "timeout" in name_cf
        or "connection" in name_cf
        or name_cf in {"internalservererror", "badgatewayerror", "serviceunavailableerror", "gatewaytimeouterror"}
        or status in {408, 500, 502, 503, 504}
        or any(
            cue in msg
            for cue in (
                "timed out",
                "readtimeout",
                "connection error",
                "connection reset",
                "server disconnected",
                "remoteprotocolerror",
                "incomplete chunked read",
                "peer closed",
                "could not contact dns",
            )
        )
    )


class LLMClient:
    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self._primary_circuit_open_until: float = 0.0

    @property
    def configured(self) -> bool:
        return self._settings.llm_configured

    def _ensure_configured(self) -> None:
        if not self.configured:
            raise ConfigurationError("尚未配置 LLM（SAG_LLM_PROVIDER / SAG_LLM_API_KEY / SAG_LLM_MODEL）")

    async def _create_completion(
        self,
        messages: list[Message],
        *,
        stream: bool = False,
        tools: list[dict] | None = None,
        tool_choice: str | dict | None = None,
        response_format: dict[str, Any] | None = None,
        extra_body: Mapping[str, Any] | None = None,
        model_override: str | None = None,
        api_base_override: str | None = None,
        api_key_override: str | None = None,
        failover_managed: bool = False,
        timeout_cap_seconds: float | httpx.Timeout | None = None,
    ) -> Any:
        effective_model = self._settings.routed_llm_model
        if model_override and model_override.strip():
            raw_override = model_override.strip()
            if self._settings.routed_llm_model.startswith("openai/") and not raw_override.startswith("openai/"):
                effective_model = f"openai/{raw_override}"
            else:
                effective_model = raw_override
        req_timeout: float | httpx.Timeout = self._settings.llm_timeout_ms / 1000
        if timeout_cap_seconds is not None:
            if isinstance(timeout_cap_seconds, httpx.Timeout):
                req_timeout = timeout_cap_seconds
            else:
                req_timeout = min(float(req_timeout), float(timeout_cap_seconds))
        request: dict[str, Any] = {
            "model": effective_model,
            "api_key": api_key_override or self._settings.llm_api_key,
            "timeout": req_timeout,
            "num_retries": 0 if failover_managed else self._settings.llm_max_retries,
            "messages": messages,
            "temperature": self._settings.effective_llm_temperature,
            "max_tokens": self._settings.llm_max_tokens,
            "stream": stream,
        }
        if tools:
            request["tools"] = tools
            if tool_choice is not None:
                request["tool_choice"] = tool_choice
        if response_format is not None:
            request["response_format"] = response_format
        if extra_body:
            merged_eb = dict(self._settings.llm_extra_body) if self._settings.llm_extra_body else {}
            merged_eb.update(extra_body)
            request["extra_body"] = merged_eb
        eff_base = api_base_override or self._settings.llm_base_url
        if eff_base:
            request["api_base"] = eff_base
        normalized = apply_litellm_completion_policy(self._settings, request)
        try:
            return await _litellm_completion(**normalized)
        except Exception as err:
            if stream and "stream_options" in normalized and "stream_options" in str(err).casefold():
                fallback_request = dict(request)
                fallback_request["stream_options"] = None
                return await _litellm_completion(**apply_litellm_completion_policy(self._settings, fallback_request))
            if not stream and should_downgrade_json_schema(err, normalized, self._settings):
                json_obj_req = _with_json_object(normalized)
                try:
                    return await _litellm_completion(**json_obj_req)
                except Exception as inner_err:
                    status = getattr(inner_err, "status_code", None)
                    if status in {400, 422} and "response_format" in str(inner_err).casefold():
                        plain_req = dict(json_obj_req)
                        plain_req.pop("response_format", None)
                        return await _litellm_completion(**plain_req)
                    raise
            if (
                not stream
                and "response_format" in normalized
                and getattr(err, "status_code", None) in {400, 422}
                and "response_format" in str(err).casefold()
            ):
                plain_req = dict(normalized)
                plain_req.pop("response_format", None)
                return await _litellm_completion(**plain_req)
            raise

    async def _create_completion_with_failover(
        self,
        messages: list[Message],
        *,
        stream: bool = False,
        tools: list[dict] | None = None,
        tool_choice: str | dict | None = None,
        response_format: dict[str, Any] | None = None,
        extra_body: Mapping[str, Any] | None = None,
        model_override: str | None = None,
    ) -> tuple[Any, str]:
        """Execute completion with jittered backoff on transient 429/503, then low-cost DeepInfra failover."""
        primary_label = (model_override or self._settings.llm_model).strip()
        route_key = model_override or self._settings.routed_llm_model
        fallbacks = _fallback_models_for_busy_error(route_key, self._settings.llm_base_url)
        sf_key = (self._settings.siliconflow_api_key or "").strip()
        sf_base = (self._settings.siliconflow_base_url or "https://api.siliconflow.com/v1").strip()
        is_deepinfra_primary = bool(
            self._settings.llm_base_url and "deepinfra" in self._settings.llm_base_url.casefold()
        )
        has_sf_cross_failover = bool(is_deepinfra_primary and sf_key)
        attempt_cap: float | httpx.Timeout | None = (
            httpx.Timeout(35.0, connect=5.5) if has_sf_cross_failover else (25.0 if fallbacks else None)
        )
        last_err: Exception | None = None

        now_mono = time.monotonic()
        if has_sf_cross_failover and (now_mono < self._primary_circuit_open_until or is_deepinfra_host_breaker_open()):
            res = await self._create_completion(
                messages,
                stream=stream,
                tools=tools,
                tool_choice=tool_choice,
                response_format=response_format,
                extra_body=extra_body,
                model_override="deepseek-ai/DeepSeek-V4-Flash",
                api_base_override=sf_base,
                api_key_override=sf_key,
                failover_managed=True,
                timeout_cap_seconds=55.0,
            )
            return res, "siliconflow/deepseek-ai/DeepSeek-V4-Flash"

        for attempt in range(_BUSY_PRIMARY_JITTER_RETRIES + 1):
            try:
                res = await self._create_completion(
                    messages,
                    stream=stream,
                    tools=tools,
                    tool_choice=tool_choice,
                    response_format=response_format,
                    extra_body=extra_body,
                    model_override=model_override,
                    failover_managed=True,
                    timeout_cap_seconds=attempt_cap,
                )
                return res, primary_label
            except Exception as err:  # noqa: BLE001
                last_err = err
                if not _is_busy_rate_limit_error(err):
                    raise
                is_transport_or_5xx = _is_host_or_transport_failure(err)
                if has_sf_cross_failover and is_transport_or_5xx:
                    # Trip shared 300s circuit breaker so LLM, Embedding & Reranker all fail over immediately
                    self._primary_circuit_open_until = time.monotonic() + 300.0
                    trip_deepinfra_host_breaker(300.0)
                    log.warning(
                        "Primary LLM host %s failed (%s); opening 300s breaker -> SiliconFlow DeepSeek-V4-Flash",
                        self._settings.llm_base_url,
                        type(err).__name__,
                    )
                    res = await self._create_completion(
                        messages,
                        stream=stream,
                        tools=tools,
                        tool_choice=tool_choice,
                        response_format=response_format,
                        extra_body=extra_body,
                        model_override="deepseek-ai/DeepSeek-V4-Flash",
                        api_base_override=sf_base,
                        api_key_override=sf_key,
                        failover_managed=True,
                        timeout_cap_seconds=55.0,
                    )
                    return res, "siliconflow/deepseek-ai/DeepSeek-V4-Flash"
                if fallbacks and is_transport_or_5xx:
                    # On read/connect timeout when healthy fallback models exist, fail over immediately
                    break
                if attempt < _BUSY_PRIMARY_JITTER_RETRIES:
                    delay = _busy_backoff_delay(attempt)
                    log.warning(
                        "Primary LLM %s busy (%s); backoff+jitter retry %d/%d in %.2fs",
                        primary_label,
                        type(err).__name__,
                        attempt + 1,
                        _BUSY_PRIMARY_JITTER_RETRIES,
                        delay,
                    )
                    await asyncio.sleep(delay)

        assert last_err is not None
        for fb_model in fallbacks:
            log.warning(
                "Primary LLM %s still busy (%s); failing over to %s",
                primary_label,
                type(last_err).__name__,
                fb_model,
            )
            try:
                res = await self._create_completion(
                    messages,
                    stream=stream,
                    tools=tools,
                    tool_choice=tool_choice,
                    response_format=response_format,
                    extra_body=extra_body,
                    model_override=fb_model,
                    failover_managed=True,
                    timeout_cap_seconds=attempt_cap,
                )
                return res, fb_model
            except Exception as fb_err:  # noqa: BLE001
                last_err = fb_err
                if _is_busy_rate_limit_error(fb_err):
                    await asyncio.sleep(_busy_backoff_delay(0))
                continue
        if has_sf_cross_failover:
            self._primary_circuit_open_until = time.monotonic() + 300.0
            trip_deepinfra_host_breaker(300.0)
            res = await self._create_completion(
                messages,
                stream=stream,
                tools=tools,
                tool_choice=tool_choice,
                response_format=response_format,
                extra_body=extra_body,
                model_override="deepseek-ai/DeepSeek-V4-Flash",
                api_base_override=sf_base,
                api_key_override=sf_key,
                failover_managed=True,
                timeout_cap_seconds=55.0,
            )
            return res, "siliconflow/deepseek-ai/DeepSeek-V4-Flash"
        raise last_err

    @staticmethod
    async def _close_stream(stream: Any) -> None:
        close = getattr(stream, "close", None) or getattr(stream, "aclose", None)
        if close is None:
            return
        result = close()
        if inspect.isawaitable(result):
            await result

    async def stream_turn(
        self,
        request: ModelRequest,
        cancellation: CancellationToken,
    ) -> AsyncIterator[ModelChunk]:
        """Stream one provider turn, including native function calls.

        A direct answer and a tool decision now share one provider request. This is
        the adapter required by sag_agent.ModelProvider.
        """

        self._ensure_configured()
        serialized_messages = [message.to_model_dict() for message in request.messages]
        tool_parts: dict[int, dict[str, str]] = {}
        finish_reason: str | None = None
        latest_raw_usage: Any = None
        collected_parts: list[str] = []
        usage_recorded = False
        pending_tool_notified = False
        stream = None
        active_model = self._settings.llm_model
        req_extra_body: dict[str, Any] = {}
        if isinstance(request.metadata.get("extra_body"), Mapping):
            req_extra_body.update(request.metadata["extra_body"])
        if request.metadata.get("enable_thinking") is True:
            req_extra_body["enable_thinking"] = True
            tmpl_kw = dict(req_extra_body.get("chat_template_kwargs") or {})
            tmpl_kw["enable_thinking"] = True
            req_extra_body["chat_template_kwargs"] = tmpl_kw
            t_budget = request.metadata.get("thinking_budget")
            if isinstance(t_budget, int) and t_budget > 0:
                req_extra_body["thinking_budget"] = t_budget
        elif request.metadata.get("enable_thinking") is False:
            req_extra_body["enable_thinking"] = False
        try:
            stream, active_model = await self._create_completion_with_failover(
                serialized_messages,
                tools=list(request.tools) or None,
                tool_choice=request.tool_choice if request.tools else None,
                extra_body=req_extra_body or None,
                stream=True,
            )
        except Exception as first_err:  # noqa: BLE001
            log.warning("LLM 轮次流式调用失败：%s", first_err)
            raise _classify_llm_error(first_err, stage=ErrorStage.GENERATE) from first_err
        stream_attempt = 0
        try:
            while True:
                try:
                    async for chunk in stream:
                        cancellation.raise_if_cancelled()
                        raw_usage = _attr(chunk, "usage")
                        if raw_usage is not None:
                            latest_raw_usage = raw_usage
                            prompt_details = _attr(raw_usage, "prompt_tokens_details")
                            completion_details = _attr(raw_usage, "completion_tokens_details")
                            cached_tok = int(
                                _attr(prompt_details, "cached_tokens", 0)
                                or _attr(raw_usage, "prompt_cache_hit_tokens", 0)
                                or _attr(raw_usage, "cached_tokens", 0)
                                or 0
                            )
                            yield ModelChunk(
                                usage=Usage(
                                    input_tokens=int(_attr(raw_usage, "prompt_tokens", 0) or 0),
                                    output_tokens=int(_attr(raw_usage, "completion_tokens", 0) or 0),
                                    cached_tokens=cached_tok,
                                    reasoning_tokens=int(
                                        _attr(completion_details, "reasoning_tokens", 0)
                                        or _attr(raw_usage, "reasoning_tokens", 0)
                                        or 0
                                    ),
                                )
                            )
                        choices = _attr(chunk, "choices", []) or []
                        if not choices:
                            continue
                        choice = choices[0]
                        finish_reason = _attr(choice, "finish_reason") or finish_reason
                        delta = _attr(choice, "delta", {})
                        reasoning_tok = _attr(delta, "reasoning_content") or _attr(delta, "reasoning")
                        if reasoning_tok:
                            yield ModelChunk(reasoning_delta=str(reasoning_tok))
                        token = _attr(delta, "content")
                        if token:
                            collected_parts.append(token)
                            yield ModelChunk(text_delta=token)
                        raw_tool_deltas = _attr(delta, "tool_calls") or []
                        if raw_tool_deltas and not pending_tool_notified:
                            pending_tool_notified = True
                            yield ModelChunk(has_pending_tool_call=True)
                        for fallback_index, tool_delta in enumerate(raw_tool_deltas):
                            index = _attr(tool_delta, "index")
                            index = fallback_index if index is None else int(index)
                            part = tool_parts.setdefault(index, {"id": "", "name": "", "arguments": ""})
                            tool_id = _attr(tool_delta, "id")
                            if tool_id:
                                part["id"] += str(tool_id)
                            function = _attr(tool_delta, "function")
                            if function is not None:
                                name = _attr(function, "name")
                                arguments = _attr(function, "arguments")
                                if name:
                                    part["name"] += str(name)
                                if arguments:
                                    part["arguments"] += (
                                        arguments
                                        if isinstance(arguments, str)
                                        else json.dumps(arguments, ensure_ascii=False)
                                    )
                    break
                except asyncio.CancelledError:
                    raise
                except Exception as e:  # noqa: BLE001
                    sf_key = (self._settings.siliconflow_api_key or "").strip()
                    can_recover_pre_content = (
                        stream_attempt == 0
                        and not collected_parts
                        and not tool_parts
                        and bool(sf_key)
                        and not active_model.startswith("siliconflow/")
                        and _is_busy_rate_limit_error(e)
                    )
                    if can_recover_pre_content:
                        stream_attempt += 1
                        try:
                            await self._close_stream(stream)
                        except Exception:  # noqa: BLE001
                            pass
                        self._primary_circuit_open_until = time.monotonic() + 300.0
                        trip_deepinfra_host_breaker(300.0)
                        log.warning(
                            "Primary stream %s dropped pre-answer (%s); recovering seamlessly via SiliconFlow",
                            active_model,
                            e,
                        )
                        stream, active_model = await self._create_completion_with_failover(
                            serialized_messages,
                            tools=list(request.tools) or None,
                            tool_choice=request.tool_choice if request.tools else None,
                            extra_body=req_extra_body or None,
                            stream=True,
                        )
                        continue
                    raise

            if latest_raw_usage is not None or collected_parts or tool_parts:
                tool_completion_text = "".join(collected_parts) + "".join(
                    p.get("name", "") + p.get("arguments", "") for p in tool_parts.values()
                )
                record_llm_usage(
                    model=active_model,
                    usage=extract_chat_usage(latest_raw_usage, serialized_messages, tool_completion_text),
                    component="agent_turn",
                )
                usage_recorded = True

            calls: list[RuntimeToolCall] = []
            for index in sorted(tool_parts):
                part = tool_parts[index]
                raw_arguments = part["arguments"] or "{}"
                parse_error = None
                arguments: dict = {}
                try:
                    candidate = json.loads(raw_arguments)
                    if isinstance(candidate, dict):
                        arguments = candidate
                    else:
                        parse_error = "tool arguments must decode to an object"
                except (json.JSONDecodeError, TypeError) as exc:
                    parse_error = str(exc)
                calls.append(
                    RuntimeToolCall(
                        id=part["id"] or f"tool-{request.turn}-{index}",
                        name=part["name"],
                        arguments=arguments,
                        raw_arguments=raw_arguments,
                        parse_error=parse_error,
                    )
                )
            if calls or finish_reason:
                yield ModelChunk(tool_calls=tuple(calls), finish_reason=finish_reason)
        except asyncio.CancelledError:
            raise
        except Exception as e:  # noqa: BLE001
            log.warning("LLM 轮次流式调用失败：%s", e)
            raise _classify_llm_error(e, stage=ErrorStage.GENERATE) from e
        finally:
            if not usage_recorded and (latest_raw_usage is not None or collected_parts or tool_parts):
                tool_completion_text = "".join(collected_parts) + "".join(
                    p.get("name", "") + p.get("arguments", "") for p in tool_parts.values()
                )
                record_llm_usage(
                    model=active_model,
                    usage=extract_chat_usage(latest_raw_usage, serialized_messages, tool_completion_text),
                    component="agent_turn",
                )
                usage_recorded = True
            if stream is not None:
                try:
                    await self._close_stream(stream)
                except Exception as e:  # noqa: BLE001
                    log.debug("LLM 轮次流关闭失败：%s", e)

    async def complete(
        self,
        messages: list[Message],
        *,
        response_format: dict[str, Any] | None = None,
        model_override: str | None = None,
    ) -> str:
        self._ensure_configured()
        try:
            resp, active_model = await self._create_completion_with_failover(
                messages,
                response_format=response_format,
                model_override=model_override,
            )
            choices = _attr(resp, "choices", []) or []
            if not choices:
                raise UpstreamError(
                    "模型未返回候选答案",
                    code=ErrorCode.LLM_EMPTY_RESPONSE,
                    layer=ErrorLayer.LLM,
                    stage=ErrorStage.GENERATE,
                )
            content = _attr(_attr(choices[0], "message", {}), "content", "") or ""
            record_llm_usage(
                model=active_model,
                usage=extract_chat_usage(_attr(resp, "usage"), messages, content),
            )
            return content
        except ApiError:
            raise
        except Exception as e:  # noqa: BLE001
            raise _classify_llm_error(e, stage=ErrorStage.GENERATE) from e

    async def stream_complete(self, messages: list[Message]) -> AsyncIterator[str]:
        """Stream plain text completion deltas without the Agent/tool protocol."""

        self._ensure_configured()
        stream = None
        active_model = self._settings.llm_model
        latest_raw_usage: Any = None
        collected_parts: list[str] = []
        usage_recorded = False
        try:
            stream, active_model = await self._create_completion_with_failover(messages, stream=True)
            async for chunk in stream:
                raw_usage = _attr(chunk, "usage")
                if raw_usage is not None:
                    latest_raw_usage = raw_usage
                choices = _attr(chunk, "choices", []) or []
                if not choices:
                    continue
                token = _attr(_attr(choices[0], "delta", {}), "content")
                if token:
                    collected_parts.append(token)
                    yield token
            if latest_raw_usage is not None or collected_parts:
                record_llm_usage(
                    model=active_model,
                    usage=extract_chat_usage(latest_raw_usage, messages, "".join(collected_parts)),
                )
                usage_recorded = True
        except asyncio.CancelledError:
            raise
        except Exception as e:  # noqa: BLE001
            raise _classify_llm_error(e, stage=ErrorStage.GENERATE) from e
        finally:
            if not usage_recorded and (latest_raw_usage is not None or collected_parts):
                record_llm_usage(
                    model=active_model,
                    usage=extract_chat_usage(latest_raw_usage, messages, "".join(collected_parts)),
                )
                usage_recorded = True
            # Closing explicitly makes browser aborts release the upstream HTTP
            # connection immediately, even when the stream is only partly read.
            if stream is not None:
                try:
                    await self._close_stream(stream)
                except Exception as e:  # noqa: BLE001
                    log.debug("LLM 流关闭失败：%s", e)
