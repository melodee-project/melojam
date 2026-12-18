import { CheckCircle2, Info, X, XCircle } from "lucide-react";
import { useAccountStore } from "../lib/account";
import { useToastStore } from "../lib/toast";
import { Avatar } from "./Avatar";

export function Toaster() {
  const toasts = useToastStore((state) => state.toasts);
  const dismiss = useToastStore((state) => state.dismiss);
  const account = useAccountStore((state) => state.account);
  if (toasts.length === 0) return null;

  return (
    <div className="toaster" role="region" aria-label="Notifications">
      {toasts.map((toast) => {
        const Icon = toast.tone === "success" ? CheckCircle2 : toast.tone === "error" ? XCircle : Info;
        return (
          <div key={toast.id} className={`toast toast--${toast.tone}`} role="status">
            {account ? (
              <Avatar
                revision={account.avatarRevision}
                displayName={account.displayName}
                size={48}
                className="toast__avatar"
                priority
              />
            ) : (
              <span className="toast__icon">
                <Icon size={18} />
              </span>
            )}
            <div className="toast__copy">
              <strong>{toast.title}</strong>
              {toast.message ? <span>{toast.message}</span> : null}
            </div>
            <button
              type="button"
              className="toast__close"
              aria-label="Dismiss notification"
              onClick={() => dismiss(toast.id)}
            >
              <X size={15} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
