"use client";
// Minimal sign-in page. Magic-link only, no password.
// Editorial substrate per DESIGN.md (Bone bg, moss-charcoal ink, sage accent).

import { useState } from "react";

export default function SignInPage() {
  const [email, setEmail] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/magic-link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.message ?? "Couldn't send the link. Try again.");
      } else {
        setDone(true);
      }
    } catch {
      setError("Couldn't reach the server. Try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main
      style={{
        minHeight: "100vh",
        background: "#DFD8C5",
        color: "#2A332E",
        fontFamily: "Inter, system-ui, sans-serif",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "1.5rem",
      }}
    >
      <div style={{ maxWidth: "28rem", width: "100%" }}>
        <h1
          style={{
            fontFamily: "'Cormorant Garamond', serif",
            fontWeight: 500,
            fontSize: "2.5rem",
            lineHeight: 1.2,
            margin: "0 0 0.5rem",
            letterSpacing: "-0.015em",
          }}
        >
          Sign in to Talanti.
        </h1>
        <p style={{ color: "#5C615A", lineHeight: 1.6, margin: "0 0 2rem" }}>
          One link, no password. Your work history will travel with you across scans.
        </p>

        {!done ? (
          <form onSubmit={onSubmit}>
            <label htmlFor="email" style={{ display: "block", fontSize: "0.85rem", color: "#5C615A", marginBottom: "0.4rem" }}>
              Email
            </label>
            <input
              id="email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              style={{
                width: "100%",
                padding: "0.7rem 0.8rem",
                fontSize: "1rem",
                fontFamily: "inherit",
                color: "inherit",
                background: "#ECE4D7",
                border: "1px solid #CFC4AE",
                borderRadius: "2px",
                outline: "none",
              }}
              disabled={submitting}
            />
            <button
              type="submit"
              disabled={submitting || email.length === 0}
              style={{
                marginTop: "1rem",
                padding: "0.7rem 1.2rem",
                fontSize: "1rem",
                fontFamily: "inherit",
                color: "#2A332E",
                background: "#9FAC9D",
                border: "none",
                borderRadius: "2px",
                cursor: submitting ? "wait" : "pointer",
                opacity: submitting ? 0.6 : 1,
              }}
            >
              {submitting ? "Sending…" : "Send the link"}
            </button>
            {error && <p style={{ color: "#B8412C", marginTop: "1rem" }}>{error}</p>}
          </form>
        ) : (
          <div>
            <p style={{ lineHeight: 1.7 }}>
              Sent. Check your inbox for a link from Talanti. It expires in 15 minutes.
            </p>
            <p style={{ fontSize: "0.85rem", color: "#8C8E83", marginTop: "1.5rem" }}>
              No email? Check spam, or try again with a different address.
            </p>
          </div>
        )}

        <p style={{ marginTop: "3rem", fontSize: "0.85rem" }}>
          <a href="/" style={{ color: "#5C615A" }}>← back</a>
        </p>
      </div>
    </main>
  );
}
