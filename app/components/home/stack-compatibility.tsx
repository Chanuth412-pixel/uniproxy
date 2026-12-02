import Image from "next/image";

type Technology = {
  name: string;
  logo?: string;
  website?: string;
};

const technologies: readonly Technology[] = [
  { name: "Semrush", logo: "semrush.svg" },
  { name: "BitBrowser", logo: "bitbrowser.png" },
  { name: "C#", logo: "csharp.svg" },
  { name: "Lalicat", logo: "lalicat.png" },
  { name: "Dolphin Anty", logo: "dolphin-anty.svg" },
  { name: "Selenium", logo: "selenium.svg" },
  { name: "Gmail", logo: "gmail.svg" },
  { name: "MuLogin", logo: "mulogin.png" },
  { name: "Incogniton", logo: "incogniton.jpg" },
  { name: "Kameleo", logo: "kameleo.svg" },
  { name: "NSTBrowser", logo: "nstbrowser.png" },
  { name: "Undetectable", logo: "undetectable.svg" },
  { name: "Multilogin", logo: "multilogin.svg" },
  { name: "Octo Browser", logo: "octobrowser.svg" },
  { name: "GoLogin", logo: "gologin.svg" },
  { name: "Puppeteer", logo: "puppeteer.svg" },
  { name: "C++", logo: "cplusplus.svg", website: "https://isocpp.org/" },
  { name: "Playwright", logo: "playwright.svg" },
  { name: "DoubleVerify", logo: "doubleverify.svg" },
  { name: "ParseHub", logo: "parsehub.svg" },
  { name: "React", logo: "react.svg" },
  { name: "Octoparse", logo: "octoparse.svg" },
  { name: "FoxyProxy", logo: "foxyproxy.svg" },
  { name: "VMLogin", logo: "vmlogin.png" },
  { name: "Ruby", logo: "ruby.png", website: "https://www.ruby-lang.org/en/about/logo/" },
  { name: "JavaScript", logo: "javascript.svg" },
  { name: "Integral Ad Science", logo: "integral-ad-science.png" },
  { name: "AdsPower", logo: "adspower.png", website: "https://www.adspower.com/" },
  { name: "MoreLogin", logo: "morelogin.png" },
  { name: "Shopify", logo: "shopify.svg", website: "https://www.shopify.com/" },
  { name: "Proxifier", logo: "proxifier.svg" },
  { name: "Ghost Browser", logo: "ghost-browser.svg" },
  { name: "Python", logo: "python.svg" },
];

function StackTile({ technology }: { technology: Technology }) {
  const { name, logo, website } = technology;
  const needsCompactLabel = name.split(" ").some((word) => word.length >= 10);
  const content = logo ? (
    <span className="stack-compatibility__logo">
      <Image
        src={`/assets/stack-logos/${logo}`}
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
