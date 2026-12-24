import { create } from "zustand";

export type ToastTone = "success" | "error" | "info";

export type Toast = {
  id: string;
  title: string;
  message?: string;
  tone: ToastTone;
};

type ToastStore = {
  toasts: Toast[];
  push: (toast: Omit<Toast, "id">) => string;
  dismiss: (id: string) => void;
};

export const useToastStore = create<ToastStore>((set, get) => ({
  toasts: [],
  push: (toast) => {
    const id = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    set({ toasts: [...get().toasts.slice(-3), { ...toast, id }] });
    window.setTimeout(
      () => {
        set({ toasts: get().toasts.filter((item) => item.id !== id) });
      },
      toast.tone === "error" ? 6500 : 3800,
    );
    return id;
  },
  dismiss: (id) => set({ toasts: get().toasts.filter((item) => item.id !== id) }),
}));

export function notify(title: string, message?: string, tone: ToastTone = "info"): void {
  useToastStore.getState().push({ title, message, tone });
}
