const PRIVATE_TERMS = /(مدرس|مدرسة|مدرسين|مديون|فاتورة|عميل|شكوى|تليفون|هاتف|رقم)/i;
const LONG_NUMBER = /[0-9٠-٩]{5,}/;

export function isPrivateSpeechText(value) {
  const text = String(value ?? "");
  return PRIVATE_TERMS.test(text) || LONG_NUMBER.test(text);
}
