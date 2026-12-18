import { create } from "zustand";

type AccountSummary = {
  id: string;
  displayName: string;
  avatarRevision: number | null;
};

type AccountStore = {
  account: AccountSummary | null;
  setAccount: (account: AccountSummary | null) => void;
  setAvatarRevision: (revision: number | null) => void;
};

export const useAccountStore = create<AccountStore>((set, get) => ({
  account: null,
  setAccount: (account) => set({ account }),
  setAvatarRevision: (revision) => {
    const account = get().account;
    if (account) set({ account: { ...account, avatarRevision: revision } });
  },
}));
