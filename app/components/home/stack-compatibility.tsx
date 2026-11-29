import Image from "next/image";

type Technology = {
  name: string;
  logo?: string;
  website?: string;
};

const technologies: readonly Technology[] = [
  { name: "Semrush", logo: "semrush.svg" },
  { name: "BitBrowser" },
  { name: "C#", logo: "csharp.svg" },
  { name: "Lalicat" },
  { name: "Dolphin Anty" },
  { name: "Selenium", logo: "selenium.svg" },
  { name: "Gmail", logo: "gmail.svg" },
  { name: "MuLogin" },
  { name: "Incogniton" },
  { name: "Kameleo" },
  { name: "NSTBrowser" },
  { name: "Undetectable" },
  { name: "Multilogin" },
  { name: "Octo Browser" },
  { name: "GoLogin" },
  { name: "Puppeteer", logo: "puppeteer.svg" },
  { name: "C++", logo: "cplusplus.svg", website: "https://isocpp.org/" },
  { name: "Playwright", logo: "playwright.svg" },
  { name: "DoubleVerify" },
  { name: "ParseHub", logo: "parsehub.svg" },
  { name: "React", logo: "react.svg" },
  { name: "Octoparse" },
  { name: "FoxyProxy", logo: "foxyproxy.svg" },
  { name: "VMLogin" },
  { name: "Ruby", logo: "ruby.png", website: "https://www.ruby-lang.org/en/about/logo/" },
  { name: "JavaScript", logo: "javascript.svg" },
  { name: "Integral Ad Science" },
  { name: "AdsPower", logo: "adspower.png", website: "https://www.adspower.com/" },
  { name: "MoreLogin" },
  { name: "Shopify", website: "https://www.shopify.com/" },
  { name: "Proxifier" },
  { name: "Ghost Browser" },
  { name: "Python", logo: "python.svg" },
];

function StackTile({ technology }: { technology: Technology }) {
  const { name, logo, website } = technology;
  const needsCompactLabel = name.split(" ").some((word) => word.length >= 10);
  const content = logo ? (
    <span className="stack-compatibility__logo">
      <Image
        src={`/stack-logos/${logo}`}
        alt={name}
        fill
        sizes="(max-width: 639px) 36px, 40px"
        unoptimized
      />
    </span>
  ) : (
    <span className="stack-compatibility__name" data-compact={needsCompactLabel || undefined}>
      {name}
    </span>
  );

  return (
    <li className="stack-compatibility__cell">
      {website
        ? <a className="stack-compatibility__tile" href={website}>{content}</a>
        : <span className="stack-compatibility__tile">{content}</span>}
      <span className="stack-compatibility__tooltip" aria-hidden="true">{name}</span>
    </li>
  );
}

export function StackCompatibility() {
  return (
    <section className="stack-compatibility" aria-labelledby="stack-compatibility-heading">
      <div className="shell">
        <div className="stack-compatibility__panel">
          <div className="stack-compatibility__decoration" aria-hidden="true">
            {Array.from({ length: 6 }, (_, index) => (
              <span className="stack-compatibility__particle" key={index}><i /></span>
            ))}
          </div>
          <h2 className="stack-compatibility__heading" id="stack-compatibility-heading">
            Compatible With Your Existing Stack
          </h2>
          <ul className="stack-compatibility__grid" role="list">
            {technologies.map((technology) => <StackTile key={technology.name} technology={technology} />)}
          </ul>
        </div>
      </div>
    </section>
  );
}
