import { describe, it, expect } from "vitest";
import { contentSchema, markdown } from "@portfolio/content";
import { encrypt, decrypt, totp, verifyTotp } from "../server/crypto";
describe("content and authentication primitives", () => {
  it("rejects executable URLs", () => {
    expect(
      contentSchema.safeParse({
        name: "n",
        initials: "N",
        description: "",
        bio: [],
        skills: [],
        projects: [
          {
            name: "p",
            description: "",
            year: "2026",
            category: "",
            url: "javascript:alert(1)",
          },
        ],
        activities: [],
        links: [],
      }).success,
    ).toBe(false);
  });
  it("escapes HTML and rejects javascript links", () => {
    const html = markdown(
      "<script>alert(1)</script>\n[x](javascript:alert(1))",
    );
    expect(html).not.toContain("<script>");
    expect(html).not.toContain('href="javascript:');
  });
  it("supports headings and legacy line breaks", () => {
    expect(markdown("# Title\n\nA\nB")).toContain("<h1>Title</h1>");
    expect(markdown("A\nB")).toContain("<br>");
  });
  it("encrypts TOTP secrets with authenticated encryption", async () => {
    const value = await encrypt("secret", "key");
    expect(value).not.toContain("secret");
    expect(await decrypt(value, "key")).toBe("secret");
    await expect(decrypt(value, "wrong")).rejects.toThrow();
  });
  it("matches RFC 6238 SHA1 vector and rejects reused code", async () => {
    expect(await totp("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", 1)).toBe("287082");
    const step = Math.floor(Date.now() / 30000);
    const code = await totp("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", step);
    expect(await verifyTotp("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", code)).toBe(
      step,
    );
    expect(
      await verifyTotp("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", code, step),
    ).toBe(-1);
  });
});
