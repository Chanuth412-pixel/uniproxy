"use client";

import { type FormEvent, type KeyboardEvent as ReactKeyboardEvent, useEffect, useId, useRef, useState } from "react";
import {
  demoSupportFaqs,
  demoSupportSettings,
  demoSupportTransport,
  formatSupportHours,
  supportStatus,
  type SupportFaq,
  type SupportMessage,
  type SupportSettings,
} from "./support-data";
import { type SupportTab, updateSupportSession, useSupportSession } from "./support-session";

const tabs = [
  { id: "home", label: "Home" },
  { id: "chat", label: "Chat" },
  { id: "guides", label: "Guides" },
] as const;

const iconPaths = {
  home: <><path d="m3 10 9-7 9 7M5 9v11h5v-6h4v6h5V9" /></>,
  chat: <><path d="M20.5 11.5a8.5 8.5 0 0 1-12.8 7.3L3 20l1.2-4.6a8.5 8.5 0 1 1 16.3-3.9Z" /><path d="M9 11.5h.01m3 0h.01m3 0h.01" /></>,
  guides: <><path d="M12 6c-2.5-1.8-5.2-2.1-8-1.5V18c2.8-.6 5.5-.3 8 1.5m0-13.5c2.5-1.8 5.2-2.1 8-1.5V18c-2.8-.6-5.5-.3-8 1.5V6Z" /></>,
  search: <><circle cx="10.5" cy="10.5" r="6" /><path d="m15 15 4.5 4.5" /></>,
  chevron: <path d="m9 6 6 6-6 6" />,
  collapse: <path d="m6 9 6 6 6-6" />,
  send: <path d="m3 4 18 8-18 8 3-8-3-8Zm3 8h15" />,
};

function SupportIcon({ name }: { name: keyof typeof iconPaths }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {iconPaths[name]}
    </svg>
  );
}

function SupportFaqs({ faqs }: { faqs: readonly SupportFaq[] }) {
  const id = useId();
  const { expandedFaq, query } = useSupportSession();
  const keywords = query.trim().toLowerCase().split(/\s+/);
  const results = faqs.filter(({ question, answer }) => {
    const text = `${question} ${answer}`.toLowerCase();
    return keywords.every((keyword) => text.includes(keyword));
  });

  return (
    <div className="support-widget__faqs">
      <label className="support-widget__search">
        <span className="sr-only">Search support guides</span>
        <input
          type="search"
          placeholder="Find an answer"
          value={query}
          onChange={(event) => {
            const query = event.currentTarget.value;
            updateSupportSession((current) => ({ ...current, query }));
          }}
        />
        <SupportIcon name="search" />
      </label>

      <div className="support-widget__answers">
        {results.length === 0 && <p className="support-widget__empty" role="status">No answers found. Try a different search.</p>}
        {results.map(({ id: faqId, question, answer }) => {
          const expanded = expandedFaq === faqId;
          const answerId = `${id}-${faqId}`;

          return (
            <div className="support-widget__faq" key={faqId}>
              <button
                type="button"
                aria-expanded={expanded}
                aria-controls={answerId}
                onClick={() => updateSupportSession((current) => ({
                  ...current,
                  expandedFaq: expanded ? null : faqId,
                }))}
              >
                <span>{question}</span>
                <SupportIcon name="chevron" />
              </button>
              <div className="support-widget__answer" id={answerId} hidden={!expanded}>{answer}</div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

const messageTime = new Intl.DateTimeFormat("en", { hour: "numeric", minute: "2-digit" });

function ChatView({
  messages,
  draft,
  sending,
  error,
  onSend,
}: {
  messages: readonly SupportMessage[];
  draft: string;
  sending: boolean;
  error: string;
  onSend: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const history = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const list = history.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [messages, sending, error]);

  return (
    <>
      <header className="support-widget__subheader">
        <h2>Chat with our team</h2>
        <p>Demo chat. Replies are simulated and messages stay in this browser tab.</p>
      </header>
      <div className="support-widget__history" ref={history} role="log" aria-label="Conversation" aria-live="polite">
        {messages.length === 0 && <p className="support-widget__empty">Send a message to start the conversation.</p>}
        {messages.map((message) => (
          <div className="support-widget__message" key={message.id} data-author={message.author}>
            <div className="support-widget__message-meta">
              <span>{message.author === "team" ? "UniProxy support" : "You"}</span>
              {message.simulated && <span className="support-widget__simulated">Simulated</span>}
              {message.sentAt && (
                <time dateTime={message.sentAt}>{messageTime.format(new Date(message.sentAt))}</time>
              )}
            </div>
            <p>{message.body}</p>
          </div>
        ))}
        {sending && <p className="support-widget__reply-status">Simulating a reply…</p>}
      </div>
      {error && <p className="support-widget__chat-error" role="status">{error}</p>}
      <form className="support-widget__composer" onSubmit={onSend}>
        <label className="sr-only" htmlFor="uniproxy-support-message">Your message</label>
        <input
          id="uniproxy-support-message"
          name="message"
          autoComplete="off"
          maxLength={2000}
          placeholder="Write a message…"
          value={draft}
          onChange={(event) => {
            const draft = event.currentTarget.value;
            updateSupportSession((current) => ({ ...current, draft }));
          }}
        />
        <button type="submit" disabled={sending || !draft.trim()} aria-label="Send message">
          <SupportIcon name="send" />
        </button>
      </form>
    </>
  );
}

export function SupportWidget({
  settings = demoSupportSettings,
  faqs = demoSupportFaqs,
}: {
  settings?: SupportSettings;
  faqs?: readonly SupportFaq[];
} = {}) {
  const { open, tab, draft, conversation } = useSupportSession();
  const { unreadCount } = conversation;
  const id = useId();
  const panelId = `${id}-panel`;
  const viewId = `${id}-view`;
  const launcher = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLElement>(null);
  const [now, setNow] = useState<Date | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(false);

  useEffect(() => {
    if (!open) return;
    const tick = () => setNow(new Date());
    const first = window.setTimeout(tick, 0);
    const interval = window.setInterval(tick, 30_000);

    function closeOnEscape(event: KeyboardEvent) {
      const focused = document.activeElement;
      if (event.key === "Escape" && (focused === launcher.current || panel.current?.contains(focused))) {
        updateSupportSession((current) => ({ ...current, open: false }));
        launcher.current?.focus();
      }
    }

    window.addEventListener("keydown", closeOnEscape);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(interval);
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  function toggleWidget() {
    updateSupportSession((current) => ({
      ...current,
      open: !current.open,
      conversation: !current.open && current.tab === "chat"
        ? { ...current.conversation, unreadCount: 0 }
        : current.conversation,
    }));
  }

  function selectTab(tab: SupportTab) {
    updateSupportSession((current) => ({
      ...current,
      tab,
      conversation: tab === "chat"
        ? { ...current.conversation, unreadCount: 0 }
        : current.conversation,
    }));
  }

  function navigateTabs(event: ReactKeyboardEvent<HTMLButtonElement>, index: number) {
    const last = tabs.length - 1;
    const destinations: Partial<Record<string, number>> = {
      ArrowLeft: (index + last) % tabs.length,
      ArrowRight: (index + 1) % tabs.length,
      Home: 0,
      End: last,
    };
    const target = destinations[event.key];
    const next = target === undefined ? undefined : tabs[target];
    if (!next) return;

    event.preventDefault();
    selectTab(next.id);
    document.getElementById(`${id}-${next.id}`)?.focus();
  }

  async function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = draft.trim();
    if (!body || pending.current) return;

    const message: SupportMessage = {
      id: globalThis.crypto?.randomUUID?.() ?? String(Date.now()),
      author: "customer",
      body,
      sentAt: new Date().toISOString(),
      simulated: false,
    };

    pending.current = true;
    setSending(true);
    setError("");
    updateSupportSession((current) => ({
      ...current,
      draft: "",
      conversation: { ...current.conversation, messages: [...current.conversation.messages, message] },
    }));

    try {
      const replies = await demoSupportTransport.sendMessage(conversation.id, message);
      updateSupportSession((current) => ({
        ...current,
        conversation: {
          ...current.conversation,
          messages: [...current.conversation.messages, ...replies],
          unreadCount: current.open && current.tab === "chat"
            ? 0
            : current.conversation.unreadCount + replies.filter((reply) => reply.author === "team").length,
        },
      }));
    } catch {
      updateSupportSession((current) => ({
        ...current,
        draft: current.draft || body,
        conversation: {
          ...current.conversation,
          messages: current.conversation.messages.filter(({ id }) => id !== message.id),
        },
      }));
      setError("The message could not be sent. Try again.");
    } finally {
      pending.current = false;
      setSending(false);
    }
  }

  return (
    <div className="support-widget">
      <button
        type="button"
        ref={launcher}
        className="support-widget__launcher"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={open ? "Close customer support" : `Open customer support${unreadCount ? `, ${unreadCount} unread` : ""}`}
        onClick={toggleWidget}
      >
        <SupportIcon name={open ? "collapse" : "chat"} />
        {!open && unreadCount > 0 && <span className="support-widget__badge" aria-hidden="true">{unreadCount}</span>}
      </button>

      <section
        ref={panel}
        id={panelId}
        className="support-widget__panel"
        aria-label="UniProxy customer support"
        data-open={open}
        inert={!open}
      >
        <div className="support-widget__tabs" role="tablist" aria-label="Support sections">
          {tabs.map(({ id: name, label }, index) => (
            <button
              type="button"
              role="tab"
              key={name}
              id={`${id}-${name}`}
              aria-selected={tab === name}
              aria-controls={viewId}
              aria-label={name === "chat" && unreadCount ? `${label}, ${unreadCount} unread` : undefined}
              tabIndex={tab === name ? 0 : -1}
              onClick={() => selectTab(name)}
              onKeyDown={(event) => navigateTabs(event, index)}
            >
              <span className="support-widget__tab-icon">
                <SupportIcon name={name} />
                {name === "chat" && unreadCount > 0 && <span className="support-widget__badge" aria-hidden="true">{unreadCount}</span>}
              </span>
              {label}
            </button>
          ))}
        </div>

        <div
          id={viewId}
          key={tab}
          role="tabpanel"
          aria-labelledby={`${id}-${tab}`}
          className="support-widget__view"
          data-view={tab}
        >
          {tab === "home" && (
            <>
              <header className="support-widget__welcome">
                <h2>Hey there <span aria-hidden="true">👋</span></h2>
                <p>What can we help you with?</p>
              </header>
              <div className="support-widget__home-content">
                <button
                  className="support-widget__team-card"
                  type="button"
                  onClick={() => {
                    selectTab("chat");
                    document.getElementById(`${id}-chat`)?.focus();
                  }}
                >
                  <span>
                    <strong>Chat with our team</strong>
                    <span>{supportStatus(settings, now)}</span>
                    <span>Support hours · {formatSupportHours(settings)}</span>
                  </span>
                  <span className="support-widget__team-icon"><SupportIcon name="chat" /></span>
                </button>
                <SupportFaqs faqs={faqs} />
              </div>
            </>
          )}

          {tab === "chat" && (
            <ChatView messages={conversation.messages} draft={draft} sending={sending} error={error} onSend={sendMessage} />
          )}

          {tab === "guides" && (
            <>
              <header className="support-widget__subheader"><h2>Support guides</h2></header>
              <div className="support-widget__guide-content"><SupportFaqs faqs={faqs} /></div>
            </>
          )}
        </div>
      </section>
    </div>
  );
}
