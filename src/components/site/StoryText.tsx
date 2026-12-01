import { storySections, type StorySection } from "@/modules/site/story-text";

/** « 13 ans de passion » → « 13 ans » mis en grand, le reste dessous. */
function Highlight({ text }: { text: string }) {
  const figure = /^(\d[\d\s.,]*\s*\S+)\s+(.+)$/.exec(text);
  if (figure) {
    return (
      <li className="rounded-2xl bg-site-surface px-5 py-4">
        <span className="block font-site-display text-3xl leading-none text-site-accent">{figure[1]}</span>
        <span className="mt-1.5 block text-sm font-medium text-site-text">{figure[2]}</span>
      </li>
    );
  }
  return <li className="rounded-2xl bg-site-surface px-5 py-4 text-sm font-medium text-site-text">{text}</li>;
}

function Body({ section }: { section: StorySection }) {
  return (
    <div className="min-w-0 max-w-[62ch] space-y-5">
      {section.paragraphs.map((paragraph, index) => (
        <p
          key={index}
          className={
            index === 0
              ? "text-lg leading-relaxed text-site-text sm:text-xl sm:leading-relaxed"
              : "text-base leading-[1.8] text-site-muted sm:text-lg sm:leading-[1.8]"
          }
        >
          {paragraph}
        </p>
      ))}
      {section.closing && (
        <p className="!mt-9 border-l-2 border-site-accent pl-5 font-site-display text-xl italic leading-snug text-site-text sm:pl-6 sm:text-2xl">
          {section.closing}
        </p>
      )}
    </div>
  );
}

/**
 * Texte « À propos » mis en page : pour chaque personne, son nom en sous-titre, son métier et
 * ses points forts à gauche (au-dessus sur téléphone), son texte à droite.
 */
export function StoryText({ text }: { text: string }) {
  const sections = storySections(text);
  return (
    <div className="space-y-14 sm:space-y-20">
      {sections.map((section, index) =>
        section.heading ? (
          <section
            key={index}
            className={`grid gap-8 md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] md:gap-14 ${index > 0 ? "border-t border-site-border pt-14 sm:pt-20" : ""}`}
          >
            <header className="self-start md:sticky md:top-28">
              <span aria-hidden="true" className="block h-px w-12 bg-site-accent" />
              <h2 className="mt-5 font-site-display text-4xl leading-tight text-site-text sm:text-5xl">
                {section.heading}
              </h2>
              {section.tagline && (
                <p className="mt-3 font-site-display text-xl italic leading-snug text-site-accent sm:text-2xl">
                  {section.tagline}
                </p>
              )}
              {section.highlights.length > 0 && (
                <ul className="mt-6 grid gap-3 sm:grid-cols-2 md:grid-cols-1">
                  {section.highlights.map((highlight) => (
                    <Highlight key={highlight} text={highlight} />
                  ))}
                </ul>
              )}
            </header>
            <Body section={section} />
          </section>
        ) : (
          <section key={index}>
            <Body section={section} />
          </section>
        ),
      )}
    </div>
  );
}
