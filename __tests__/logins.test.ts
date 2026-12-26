import { normalizeLoginUrl } from "@/lib/logins";
test("normalizeLoginUrl", () => {
  expect(normalizeLoginUrl("login.example.com")).toBe("https://login.example.com/");
  expect(normalizeLoginUrl("javascript:alert(1)")).toBeNull();
  expect(normalizeLoginUrl("nodots")).toBeNull();
  expect(normalizeLoginUrl("")).toBeNull();
});
