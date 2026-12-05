"use client";

/**
 * Lỗi ở chính bố cục gốc (hiếm): không dùng được giao diện chung nên chỉ dựng trang tối giản,
 * vẫn bằng tiếng Việt và cùng bảng màu.
 */
export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="vi">
      <body style={{ margin: 0, minHeight: "100dvh", display: "flex", alignItems: "center", justifyContent: "center", background: "#F8FAFC", color: "#0F172A", fontFamily: "system-ui, 'Segoe UI', Roboto, sans-serif" }}>
        <main style={{ maxWidth: 440, padding: 24 }}>
          <h1 style={{ fontSize: 24, fontWeight: 600, margin: 0 }}>HealthChain gặp sự cố</h1>
          <p style={{ fontSize: 16, lineHeight: 1.6, color: "#475569", margin: "8px 0 24px" }}>
            Hồ sơ của bạn vẫn an toàn, không có gì bị thay đổi. Bạn thử tải lại trang.
          </p>
          <button
            type="button"
            onClick={reset}
            style={{ minHeight: 48, padding: "0 20px", border: 0, borderRadius: 12, background: "#0F766E", color: "#fff", fontSize: 16, fontWeight: 600, cursor: "pointer" }}
          >
            Thử lại
          </button>
        </main>
      </body>
    </html>
  );
}
