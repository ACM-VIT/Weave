// Match the API's recovery address check, including pasted outer whitespace.
export function isValidEmail(value: string): boolean {
  const email = value.trim();
  return email.length <= 320 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}
