export type SupportDay = "Mon" | "Tue" | "Wed" | "Thu" | "Fri" | "Sat" | "Sun";

export type SupportSettings = {
  availability: "scheduled" | "online" | "offline";
  timeZone: string;
  timeZoneLabel: string;
  days: readonly SupportDay[];
  opensAt: string;
  closesAt: string;
};

export type SupportFaq = {
  id: string;
  question: string;
  answer: string;
};

export type SupportMessage = {
  id: string;
  author: "customer" | "team";
  body: string;
  sentAt?: string;
  simulated: boolean;
};

export type SupportConversation = {
  id: string;
  messages: readonly SupportMessage[];
  unreadCount: number;
};

export type SupportTransport = {
  sendMessage: (
    conversationId: string,
    message: SupportMessage,
  ) => Promise<readonly SupportMessage[]>;
};

const week: readonly SupportDay[] = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export const demoSupportSettings: SupportSettings = {
  availability: "scheduled",
  timeZone: "Europe/Helsinki",
  timeZoneLabel: "EET/EEST",
  days: week,
  opensAt: "10:00",
  closesAt: "23:00",
};

export const demoSupportFaqs: readonly SupportFaq[] = [
  {
    id: "proxy-types",
    question: "What is the difference between Datacenter and IPv6 proxies?",
    answer: "Datacenter proxies use server-hosted IPs with configurable pool sizes and bandwidth. IPv6 proxies use native IPv6 addresses for destinations that support IPv6 and are available as traffic packages or fixed-speed plans.",
  },
  {
    id: "authentication",
    question: "What authentication methods are supported?",
    answer: "Datacenter proxies support username and password authentication or IP binding. IPv6 proxies use username and password authentication.",
  },
  {
    id: "protocols",
    question: "What protocols are supported?",
    answer: "Datacenter and IPv6 proxies support HTTP and SOCKS5. Datacenter packages also support UDP.",
  },
  {
    id: "contact",
    question: "How can I get support?",
    answer: "Open the Chat tab to try the support conversation. This preview uses simulated replies. Use the contact details in the site footer to reach UniProxy.",
  },
  {
    id: "locations",
    question: "What locations are available?",
    answer: "Datacenter pools are listed for the US, UK, Canada, Germany and the Netherlands. IPv6 gateways are listed for the US, UK, Germany and the Netherlands.",
  },
  {
    id: "bandwidth",
    question: "How does per-GB pricing work?",
    answer: "IPv6 per-GB packages include a set amount of bandwidth. The configurator shows the total and the effective rate per gigabyte. Datacenter pricing depends on IP count, bandwidth and term.",
  },
];

export const demoSupportConversation: SupportConversation = {
  id: "uniproxy-demo",
  messages: [
    {
      id: "welcome",
      author: "team",
      body: "Welcome to UniProxy support. What can we help you with?",
      simulated: true,
    },
  ],
  unreadCount: 0,
};

export const demoSupportTransport: SupportTransport = {
  async sendMessage(_conversationId, message) {
    await new Promise<void>((resolve) => window.setTimeout(resolve, 650));

    return [{
      id: `reply-${message.id}`,
      author: "team",
      body: "Thanks for trying UniProxy chat. In the live widget, the support team will reply here. You can find common setup and pricing questions in Guides.",
      sentAt: new Date().toISOString(),
      simulated: true,
    }];
  },
};

export function formatSupportHours(settings: SupportSettings) {
  if (settings.days.length === 0) return "Hours to be announced";

  const days = week.filter((day) => settings.days.includes(day));
  const label = days.length === week.length ? "Every day" : days.join(", ");
  return `${label}, ${settings.opensAt}–${settings.closesAt} ${settings.timeZoneLabel}`;
}

function toMinutes(time: string) {
  const [hour, minute] = time.split(":").map(Number);
  return hour * 60 + minute;
}

export function supportStatus(settings: SupportSettings, now: Date | null) {
  if (settings.availability === "online") return "Our team is available";
  if (settings.availability === "offline" || settings.days.length === 0) {
    return "Our team is currently offline";
  }
  if (!now) return "Available during support hours";

  const clock = new Intl.DateTimeFormat("en-US", {
    timeZone: settings.timeZone,
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const day = clock.find((part) => part.type === "weekday")?.value as SupportDay;
  const hour = Number(clock.find((part) => part.type === "hour")?.value);
  const minute = Number(clock.find((part) => part.type === "minute")?.value);
  const currentMinute = hour * 60 + minute;
  const start = toMinutes(settings.opensAt);
  const end = toMinutes(settings.closesAt);
  const opensToday = settings.days.includes(day);
  const previousDay = week[(week.indexOf(day) + 6) % week.length];
  const overnight = end <= start;
  const openFromYesterday = overnight && settings.days.includes(previousDay) && currentMinute < end;

  if (openFromYesterday || (opensToday && currentMinute >= start && (overnight || currentMinute < end))) {
    return "Our team is available";
  }

  const minutesUntilOpening = start - currentMinute;
  if (opensToday && minutesUntilOpening > 0 && minutesUntilOpening <= 60) {
    return `We’ll be back online in ${minutesUntilOpening} minute${minutesUntilOpening === 1 ? "" : "s"}`;
  }

  return "Our team is currently offline";
}
