import axios, { AxiosInstance } from 'axios';
import { config } from '../config';
import { CircuitBreaker } from './circuitBreaker';

class AIEngineService {
  private client: AxiosInstance;
  private circuitBreaker: CircuitBreaker;
  private historyBreaker: CircuitBreaker;

  constructor() {
    this.client = axios.create({
      baseURL: config.aiEngineUrl,
      timeout: 800,
      headers: {
        'Content-Type': 'application/json',
        'X-Admin-Token': config.aiEngineAdminToken,
      },
    });

    this.circuitBreaker = new CircuitBreaker({
      failureThreshold: 4,
      recoveryTimeoutMs: 20_000,
      halfOpenMaxAttempts: 1,
    });

    // Isolate historical/chart/analytical calls so a slow OHLCV or fundamentals fetch
    // never trips the real-time market quote/orderbook/snapshot circuit breaker.
    this.historyBreaker = new CircuitBreaker({
      failureThreshold: 5,
      recoveryTimeoutMs: 12_000,
      halfOpenMaxAttempts: 1,
    });
  }

  async getIndices() {
    return this.circuitBreaker.execute(async () => {
      const { data } = await this.client.get('/api/market/indices');
      return data;
    });
  }

  async getMarketBreadth() {
    return this.circuitBreaker.execute(async () => {
      const { data } = await this.client.get('/api/market/breadth');
      return data;
    });
  }

  async getMarketSnapshot(exchange?: string) {
    return this.circuitBreaker.execute(async () => {
      const { data } = await this.client.get('/api/market/snapshot', {
        params: exchange ? { exchange } : undefined,
      });
      return data;
    });
  }

  async getStockList(exchange?: string) {
    return this.circuitBreaker.execute(async () => {
      const { data } = await this.client.get('/api/market/stocks', {
        params: exchange ? { exchange } : undefined,
      });
      return data;
    });
  }

  async getLiquidity() {
    return this.circuitBreaker.execute(async () => {
      const { data } = await this.client.get('/api/market/liquidity');
      return data;
    });
  }

  async getHeatmap() {
    return this.circuitBreaker.execute(async () => {
      const { data } = await this.client.get('/api/market/heatmap');
      return data;
    });
  }

  async searchSymbols(q: string) {
    return this.circuitBreaker.execute(async () => {
      const { data } = await this.client.get('/api/market/search', { params: { q } });
      return data;
    });
  }

  async getProfile(symbol: string) {
    return this.circuitBreaker.execute(async () => {
      const { data } = await this.client.get(`/api/stock/${symbol}/profile`);
      return data;
    });
  }

  async getOHLCV(symbol: string, params: { interval?: string; start?: string; end?: string; limit?: number }) {
    return this.historyBreaker.execute(async () => {
      const { data } = await this.client.get(`/api/stock/${symbol}/ohlcv`, {
        params,
        timeout: 2_500,
      });
      return data;
    });
  }

  async getQuote(symbol: string) {
    return this.circuitBreaker.execute(async () => {
      const { data } = await this.client.get(`/api/stock/${symbol}/quote`);
      return data;
    });
  }

  async getOrderBook(symbol: string) {
    return this.circuitBreaker.execute(async () => {
      const { data } = await this.client.get(`/api/stock/${symbol}/orderbook`);
      return data;
    });
  }

  async getTrades(symbol: string) {
    return this.circuitBreaker.execute(async () => {
      const { data } = await this.client.get(`/api/stock/${symbol}/trades`);
      return data;
    });
  }

  async getFundamentals(symbol: string) {
    return this.circuitBreaker.execute(async () => {
      const { data } = await this.client.get(`/api/stock/${symbol}/fundamentals`, { timeout: 30_000 });
      return data;
    });
  }

  async getTechnicalIndicators(symbol: string) {
    return this.circuitBreaker.execute(async () => {
      const { data } = await this.client.get(`/api/stock/${symbol}/technical-indicators`);
      return data;
    });
  }

  async screenStocks(filters: Record<string, unknown>) {
    return this.circuitBreaker.execute(async () => {
      const { data } = await this.client.post('/api/screener/filter', filters, { timeout: 120_000 });
      return data;
    });
  }

  async getBuiltinPresets() {
    return this.circuitBreaker.execute(async () => {
      const { data } = await this.client.get('/api/screener/presets/builtin');
      return data;
    });
  }

  async chatStream(prompt: string, context?: Record<string, unknown>) {
    return this.client.post(
      '/api/ai/chat',
      { prompt, context },
      { responseType: 'stream', timeout: 120_000 },
    );
  }

  async submitBacktest(body: Record<string, unknown>) {
    return this.circuitBreaker.execute(async () => {
      const { data } = await this.client.post('/api/backtest/run', body, { timeout: 120_000 });
      return data;
    });
  }

  async getBacktestStatus(jobId: string, userId: string) {
    return this.circuitBreaker.execute(async () => {
      const { data } = await this.client.get(`/api/backtest/status/${jobId}`, { params: { user_id: userId } });
      return data;
    });
  }

  async getBacktestHistory(userId: string) {
    return this.circuitBreaker.execute(async () => {
      const { data } = await this.client.get('/api/backtest/history', { params: { user_id: userId } });
      return data;
    });
  }

  async getBacktestResults(runId: string, userId: string) {
    return this.circuitBreaker.execute(async () => {
      const { data } = await this.client.get(`/api/backtest/results/${encodeURIComponent(runId)}`, { params: { user_id: userId } });
      return data;
    });
  }

  async subscribeStreamSymbols(symbols: string[]) {
    return this.circuitBreaker.execute(async () => {
      const { data } = await this.client.post('/api/stream/subscribe', { symbols });
      return data;
    });
  }

  async unsubscribeStreamSymbols(symbols: string[]) {
    return this.circuitBreaker.execute(async () => {
      const { data } = await this.client.post('/api/stream/unsubscribe', { symbols });
      return data;
    });
  }

  async subscribeStreamOhlc(symbols: string[], resolution: string) {
    return this.circuitBreaker.execute(async () => {
      const { data } = await this.client.post('/api/stream/subscribe/ohlc', { symbols, resolution });
      return data;
    });
  }

  async unsubscribeStreamOhlc(symbols: string[], resolution: string) {
    return this.circuitBreaker.execute(async () => {
      const { data } = await this.client.post('/api/stream/unsubscribe/ohlc', { symbols, resolution });
      return data;
    });
  }

  async getStreamStatus() {
    return this.circuitBreaker.execute(async () => {
      const { data } = await this.client.get('/api/stream/status');
      return data;
    });
  }

  async getStreamAssignment(symbol: string) {
    return this.circuitBreaker.execute(async () => {
      const { data } = await this.client.get(`/api/stream/assignment/${encodeURIComponent(symbol)}`);
      return data;
    });
  }

  get circuitBreakerStats() {
    return this.circuitBreaker.stats;
  }

  async getAIContext(symbol: string) {
    return this.circuitBreaker.execute(async () => {
      const { data } = await this.client.get(`/api/stock/${symbol}/ai-context`, { timeout: 60_000 });
      return data;
    });
  }

  async getFactorScores(symbol: string) {
    return this.circuitBreaker.execute(async () => {
      const { data } = await this.client.get(`/api/stock/${symbol}/factor-scores`, { timeout: 30_000 });
      return data;
    });
  }

  async getForeignFlow(symbol: string) {
    return this.circuitBreaker.execute(async () => {
      const { data } = await this.client.get(`/api/stock/${symbol}/foreign-flow`);
      return data;
    });
  }

  async getDividends(symbol: string) {
    return this.circuitBreaker.execute(async () => {
      const { data } = await this.client.get(`/api/stock/${symbol}/dividends`);
      return data;
    });
  }

  async getMarketExtras(symbol: string) {
    return this.circuitBreaker.execute(async () => {
      const { data } = await this.client.get(`/api/stock/${symbol}/market-extras`);
      return data;
    });
  }

  async getSentiment(symbol: string) {
    return this.circuitBreaker.execute(async () => {
      const { data } = await this.client.get(`/api/stock/${symbol}/sentiment`);
      return data;
    });
  }

  async getMacro() {
    return this.circuitBreaker.execute(async () => {
      const { data } = await this.client.get('/api/stock/macro');
      return data;
    });
  }

  async getDailyPipelineStatus() {
    return this.circuitBreaker.execute(async () => {
      const { data } = await this.client.get('/api/admin/daily-pipeline/status');
      return data;
    });
  }
}

export const aiEngineService = new AIEngineService();
