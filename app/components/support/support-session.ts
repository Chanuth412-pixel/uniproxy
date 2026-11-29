import { useSyncExternalStore } from "react";
import { demoSupportConversation, type SupportConversation, type SupportMessage } from "./support-data";

export type SupportTab = "home" | "chat" | "guides";

type SupportSession = {
  open: boolean;
  tab: SupportTab;
  draft: string;
  query: string;
  expandedFaq: string | null;
  conversation: SupportConversation;
};

const storageKey = "uniproxy-support-v1";
const initialSession: SupportSession = {
  open: false,
  tab: "home",
  draft: "",
  query: "",
  expandedFaq: null,
  conversation: demoSupportConversation,
};

let session: SupportSession | undefined;
const listeners = new Set<() => void>();

function isSupportMessage(value: unknown): value is SupportMessage {
  if (typeof value !== "object" || value === null) return false;
  const message = value as Partial<SupportMessage>;

  return typeof message.id === "string"
    && (message.author === "team" || message.author === "customer")
    && typeof message.body === "string"
    && typeof message.simulated === "boolean"
    && (message.sentAt === undefined || (
      typeof message.sentAt === "string" && Number.isFinite(Date.parse(message.sentAt))
    ));
}

function isSupportSession(value: unknown): value is SupportSession {
  if (typeof value !== "object" || value === null) return false;
  const data = value as Partial<SupportSession>;
  const conversation = data.conversation;

  return typeof data.open === "boolean"
    && (data.tab === "home" || data.tab === "chat" || data.tab === "guides")
    && typeof data.draft === "string"
    && typeof data.query === "string"
    && (data.expandedFaq === null || typeof data.expandedFaq === "string")
    && typeof conversation === "object"
    && conversation !== null
    && conversation.id === demoSupportConversation.id
    && Number.isInteger(conversation.unreadCount)
    && conversation.unreadCount >= 0
    && Array.isArray(conversation.messages)
    && conversation.messages.every(isSupportMessage);
}

function readSession(): SupportSession {
  try {
    const stored = window.sessionStorage.getItem(storageKey);
    const data: unknown = stored ? JSON.parse(stored) : null;
    if (isSupportSession(data)) return data;
  } catch {
    // The widget still works in memory when storage is unavailable.
  }

  return initialSession;
}

function getSnapshot() {
  session ??= readSession();
  return session;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useSupportSession() {
  return useSyncExternalStore(subscribe, getSnapshot, () => initialSession);
}

export function updateSupportSession(update: (current: SupportSession) => SupportSession) {
  session = update(getSnapshot());

  try {
    window.sessionStorage.setItem(storageKey, JSON.stringify(session));
  } catch {
    // The in-memory state still survives client-side navigation.
  }

  listeners.forEach((listener) => listener());
}
