"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import "./code-example.css";

// Docs-style example request: language tabs, copy button, highlighted code.
// USER, PASS, HOST and PORT are placeholders for the details shown in the dashboard.

type Sample = { label: string; code: ReactNode };

const v = (name: string) => <span className="tk-var">{name}</span>;
const proxyUrl = <span className="tk-str">&quot;http://{v("USER")}:{v("PASS")}@{v("HOST")}:{v("PORT")}&quot;</span>;

const samples: Sample[] = [
  {
    label: "cURL",
    code: (
      <>
        <span className="tk-fn">curl</span> <span className="tk-dim">-x</span> http://{v("USER")}:{v("PASS")}@{v("HOST")}:{v("PORT")} https://api.ipify.org
      </>
    ),
  },
  {
    label: "Python",
    code: (
      <>
        <span className="tk-kw">import</span> requests{"\n\n"}
        proxy = {proxyUrl}{"\n"}
        r = requests.<span className="tk-fn">get</span>({"\n"}
        {"    "}<span className="tk-str">&quot;https://api.ipify.org&quot;</span>,{"\n"}
        {"    "}proxies={"{"}<span className="tk-str">&quot;http&quot;</span>: proxy, <span className="tk-str">&quot;https&quot;</span>: proxy{"}"},{"\n"}
        ){"\n"}
        <span className="tk-fn">print</span>(r.text)
      </>
    ),
  },
  {
    label: "Node.js",
    code: (
      <>
        <span className="tk-kw">import</span> {"{ fetch, ProxyAgent }"} <span className="tk-kw">from</span> <span className="tk-str">&quot;undici&quot;</span>;{"\n\n"}
        <span className="tk-kw">const</span> agent = <span className="tk-kw">new</span> <span className="tk-fn">ProxyAgent</span>({"\n"}
        {"  "}{proxyUrl}{"\n"}
        );{"\n"}
        <span className="tk-kw">const</span> res = <span className="tk-kw">await</span> <span className="tk-fn">fetch</span>(<span className="tk-str">&quot;https://api.ipify.org&quot;</span>, {"{"}{"\n"}
        {"  "}dispatcher: agent,{"\n"}
        {"}"});{"\n"}
        console.<span className="tk-fn">log</span>(<span className="tk-kw">await</span> res.<span className="tk-fn">text</span>());
      </>
    ),
  },
];

export function CodeExample() {
  const [active, setActive] = useState(0);
  const [copied, setCopied] = useState(false);
  const codeRef = useRef<HTMLElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  async function copy() {
    try {
      const text = codeRef.current?.textContent;
      if (!text) return;
      await navigator.clipboard.writeText(text);
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  }

  return (
    <figure className="code-example">
      <div className="code-example-bar">
        <div className="code-example-tabs" role="group" aria-label="Language">
          {samples.map((sample, index) => (
            <button key={sample.label} type="button" aria-pressed={active === index} onClick={() => { setActive(index); setCopied(false); }}>
              {sample.label}
            </button>
          ))}
        </div>
        <button type="button" className="code-example-copy" onClick={copy} aria-label="Copy code">
          {copied ? (
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
          ) : (
            <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2.5" /><path d="M16 8V6.5A2.5 2.5 0 0 0 13.5 4h-7A2.5 2.5 0 0 0 4 6.5v7A2.5 2.5 0 0 0 6.5 16H8" /></svg>
          )}
          <span aria-live="polite">{copied ? "Copied" : "Copy"}</span>
        </button>
      </div>
      <pre><code ref={codeRef}>{samples[active].code}</code></pre>
      <figcaption>Replace <span>USER</span>, <span>PASS</span>, <span>HOST</span> and <span>PORT</span> with the details from your dashboard.</figcaption>
    </figure>
  );
}
