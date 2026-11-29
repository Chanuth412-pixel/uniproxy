import { contactHref } from "./home/content";
import { Icon, SectionHeading } from "./ui";
import type { Question } from "../lib/catalog/products";

export function FaqSection({ questions }: { questions: readonly Question[] }) {
  return (
    <section id="faq" className="section faq">
      <div className="shell faq-layout">
        <div>
          <SectionHeading label="FAQ" title="Frequently asked questions" />
          <p>Still have a question? <a href={contactHref}>Contact our team</a>.</p>
        </div>
        <div className="faq-list">
          {questions.map(([question, answer]) => (
            <details className="surface" name="questions" key={question}>
              <summary>{question}<Icon name="plus" /></summary>
              <p>{answer}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}
