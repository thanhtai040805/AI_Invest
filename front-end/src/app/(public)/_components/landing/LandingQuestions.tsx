import { ArrowUpRight, Plus } from "lucide-react"

const QUESTIONS = [
  {
    question: "Tôi có thể xem thử trước khi tạo tài khoản không?",
    answer:
      "Có. Phần phân tích mẫu trên trang này mở trực tiếp, không cần đăng nhập. Bạn có thể đổi câu hỏi, đọc phần lập luận và mở nguồn công bố để đối chiếu trước khi tạo tài khoản.",
  },
  {
    question: "Các số liệu trong ví dụ có cập nhật trực tiếp không?",
    answer:
      "Phân tích mẫu được biên soạn từ công bố của doanh nghiệp tại kỳ báo cáo ghi trong ví dụ. Đây là nội dung minh họa, không phải câu trả lời AI được tạo trực tiếp hay giá thị trường hiện tại. Đường dẫn nguồn giúp bạn kiểm tra lại từng số liệu.",
  },
  {
    question: "AIInvest có quyết định đầu tư thay tôi không?",
    answer:
      "AIInvest hỗ trợ nghiên cứu và đối chiếu thông tin. Một điểm số hay một lập luận thuận lợi không bảo đảm kết quả đầu tư. Bạn vẫn cần đánh giá các giả định, dữ liệu còn thiếu và mức rủi ro phù hợp trước khi tự quyết định.",
  },
  {
    question: "Tôi bắt đầu sử dụng như thế nào?",
    answer:
      "Chọn Tạo tài khoản, điền thông tin và xác thực email theo hướng dẫn. Nếu đã có tài khoản, bạn có thể đăng nhập để vào không gian làm việc. Không cần tạo tài khoản để đọc ví dụ và nguồn trên landing page.",
  },
]

export function LandingQuestions() {
  return (
    <section id="faq" className="landing-section landing-questions" aria-labelledby="faq-heading">
      <div className="landing-container landing-questions-layout">
        <div>
          <h2 id="faq-heading" className="landing-heading">Trước khi bắt đầu.</h2>
          <p className="landing-intro mt-5 max-w-[32ch]">
            Hiểu cách đọc kết quả, kiểm tra nguồn và sử dụng AIInvest.
          </p>
          <a href="/signup" className="landing-text-link mt-7">
            Tạo tài khoản <ArrowUpRight size={17} aria-hidden="true" />
          </a>
        </div>
        <div className="landing-question-list">
          {QUESTIONS.map(({ question, answer }) => (
            <details key={question} className="landing-question">
              <summary>
                <span>{question}</span>
                <Plus size={18} aria-hidden="true" />
              </summary>
              <p>{answer}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  )
}
