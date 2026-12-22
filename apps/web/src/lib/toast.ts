/** Short confirmations, shown by <Toaster /> and announced to screen readers. */
let toast = { text: "", n: 0 };
let timer: ReturnType<typeof setTimeout> | undefined;
const subs = new Set<() => void>();
export function say(text: string) {
  clearTimeout(timer);
  toast = { text, n: toast.n + 1 };
  subs.forEach((f) => f());
  timer = setTimeout(() => { toast = { text: "", n: toast.n }; subs.forEach((f) => f()); }, 6000);
}
export const onToast = (f: () => void) => { subs.add(f); return () => subs.delete(f); };
export const currentToast = () => toast;
