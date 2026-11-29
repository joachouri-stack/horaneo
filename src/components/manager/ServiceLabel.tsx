"use client";

import { useLayoutEffect, useRef, useState } from "react";

const GAP = 6; // gap-1.5

/** Pastille d'initiales (« MR » pour « Massage relaxant »). */
const PILL = "rounded bg-white/70 px-1 text-[0.6875rem] font-semibold tracking-wide";

/**
 * Prénom et prestation sur une ligne, dans une case de l'agenda. On garde la prestation en
 * entier dès que la place le permet : nom complet + prestation, sinon prénom + prestation,
 * et seulement en dernier recours les initiales. La place est mesurée pour de vrai
 * (téléphone, ordinateur, colonnes côte à côte) et suivie au redimensionnement.
 */
export function AppointmentLabel({
  name,
  firstName,
  service,
  initials,
  nameClassName,
  serviceClassName,
}: {
  name: string;
  firstName: string;
  service: string;
  initials: string;
  nameClassName: string;
  serviceClassName: string;
}) {
  const box = useRef<HTMLSpanElement>(null);
  const probes = useRef<Record<string, HTMLSpanElement | null>>({});
  const [choice, setChoice] = useState<{ short: boolean; full: boolean }>({ short: false, full: true });

  useLayoutEffect(() => {
    const outer = box.current;
    if (!outer) return;
    const width = (key: string) => probes.current[key]?.offsetWidth ?? 0;
    const check = () => {
      const room = outer.clientWidth + 0.5;
      const fits = (who: string, what: string) => width(who) + GAP + width(what) <= room;
      if (fits("name", "service")) setChoice({ short: false, full: true });
      else if (fits("first", "service")) setChoice({ short: true, full: true });
      else if (fits("name", "initials")) setChoice({ short: false, full: false });
      else setChoice({ short: true, full: false });
    };
    check();
    const observer = new ResizeObserver(check);
    observer.observe(outer);
    return () => observer.disconnect();
  }, [name, firstName, service, initials]);

  const probe = (key: string, text: string, className: string) => (
    <span
      ref={(element) => {
        probes.current[key] = element;
      }}
      aria-hidden="true"
      className={`invisible absolute top-0 left-0 whitespace-nowrap ${className}`}
    >
      {text}
    </span>
  );

  return (
    <span ref={box} className="relative flex min-w-0 items-baseline gap-1.5">
      {probe("name", name, nameClassName)}
      {probe("first", firstName, nameClassName)}
      {probe("service", service, serviceClassName)}
      {probe("initials", initials, `${serviceClassName} ${PILL}`)}
      <span className={`min-w-0 truncate ${nameClassName}`}>{choice.short ? firstName : name}</span>
      {choice.full ? (
        <span className={`min-w-0 truncate ${serviceClassName}`}>{service}</span>
      ) : (
        <span title={service} className={`shrink-0 ${serviceClassName} ${PILL}`}>
          <span className="sr-only">{service}</span>
          <span aria-hidden="true">{initials}</span>
        </span>
      )}
    </span>
  );
}

/** Prestation seule sur sa ligne (case haute) : en entier si elle tient, sinon les initiales. */
export function ServiceLabel({
  full,
  initials,
  className = "",
}: {
  full: string;
  initials: string;
  className?: string;
}) {
  const box = useRef<HTMLSpanElement>(null);
  const probe = useRef<HTMLSpanElement>(null);
  const [fits, setFits] = useState(true);

  useLayoutEffect(() => {
    const outer = box.current;
    const text = probe.current;
    if (!outer || !text) return;
    const check = () => setFits(text.offsetWidth <= outer.clientWidth + 0.5);
    check();
    const observer = new ResizeObserver(check);
    observer.observe(outer);
    return () => observer.disconnect();
  }, [full]);

  return (
    <span
      ref={box}
      title={full}
      className={`relative block min-w-0 overflow-hidden whitespace-nowrap ${className}`}
    >
      <span ref={probe} aria-hidden="true" className="invisible absolute top-0 left-0">
        {full}
      </span>
      {fits ? (
        full
      ) : (
        <>
          <span className="sr-only">{full}</span>
          <span aria-hidden="true" className={PILL}>
            {initials}
          </span>
        </>
      )}
    </span>
  );
}
