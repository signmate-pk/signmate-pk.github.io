import { ArrowLeft, Printer } from "lucide-react";
import { routeHref } from "../app/router";
import { Logo } from "../components/Logo";
import { QrCode, SITE_URL } from "../components/QrCode";
import { PROBLEM_FACTS, RESULTS, RESULTS_LIMITS, WHO_SOURCE } from "../data/facts";
import { initialsOf, TEAM, TEAM_NOTE } from "../data/team";
import { FEATURES, STEPS, TECH } from "./HomePage";

/**
 * A one-page A4 poster for the exhibition stand, built from the same data as the Home page (team,
 * features, measured results, WHO facts), so it never disagrees with the site. Print it, or save it
 * as a PDF, from the button at the top (switch on "Background graphics" in the print dialog).
 */
export function PosterPage() {
  return (
    <div className="poster-page">
      <div className="poster-toolbar">
        <a className="btn" href={routeHref("home")}>
          <ArrowLeft aria-hidden="true" /> Back to Home
        </a>
        <p className="poster-toolbar__tip">
          A4 portrait. In the print window, choose a printer or <strong>Save as PDF</strong>, and switch on{" "}
          <strong>Background graphics</strong>.
        </p>
        <button type="button" className="btn btn--primary" onClick={() => window.print()}>
          <Printer aria-hidden="true" /> Print poster
        </button>
      </div>

      <article className="poster-sheet" aria-label="SignMate exhibition poster">
        <header className="poster-hero">
          <div className="poster-hero__text">
            <p className="poster-hero__eyebrow">
              <Logo size={26} /> American Sign Language → English
            </p>
            <h1 className="poster-hero__title">SignMate</h1>
            <p className="poster-hero__tagline">Breaking the silence, one sign at a time.</p>
            <p className="poster-hero__lead">
              A real-time, two-way sign language translator that runs entirely in the browser. Sign to the webcam and
              SignMate shows the words in English and says them out loud. Type back and a 3D avatar answers in signs.
            </p>
          </div>
          <div className="poster-hero__qr">
            <QrCode size={150} label={`QR code for ${SITE_URL}`} />
            <strong>Scan to try it</strong>
            <span>signmate-pk.github.io</span>
          </div>
        </header>

        <section className="poster-block">
          <h2 className="poster-h2">Why it matters</h2>
          <div className="poster-facts">
            {PROBLEM_FACTS.map((fact) => (
              <div key={fact.value} className="poster-fact">
                <span className="poster-fact__value">{fact.value}</span>
                <span className="poster-fact__label">{fact.label}</span>
              </div>
            ))}
          </div>
        </section>

        <section className="poster-block">
          <h2 className="poster-h2">What it does</h2>
          <div className="poster-features">
            {FEATURES.map((feature) => (
              <div key={feature.title} className="poster-feature">
                <span className="poster-feature__icon">{feature.icon}</span>
                <span>
                  <strong>{feature.title}</strong>
                  <span>{feature.text}</span>
                </span>
              </div>
            ))}
          </div>
        </section>

        <div className="poster-columns">
          <section className="poster-block">
            <h2 className="poster-h2">How it works</h2>
            <ol className="poster-steps">
              {STEPS.map((step, index) => (
                <li key={step.title}>
                  <span className="poster-steps__num">{index + 1}</span>
                  <span>
                    <strong>{step.title}</strong>
                    <span>{step.text}</span>
                  </span>
                </li>
              ))}
            </ol>
          </section>
          <section className="poster-block">
            <h2 className="poster-h2">Measured results</h2>
            <div className="poster-results">
              {RESULTS.map((result) => (
                <div key={result.label} className="poster-result">
                  <span className="poster-result__value">{result.value}</span>
                  <span className="poster-result__label">{result.label}</span>
                </div>
              ))}
            </div>
            <p className="poster-small">
              On signers it never saw during training, 50 everyday words. {RESULTS_LIMITS}
            </p>
          </section>
        </div>

        <footer className="poster-footer">
          <div className="poster-team">
            <h2 className="poster-h2">The team</h2>
            <ul>
              {TEAM.map((member, index) => (
                <li key={index}>
                  <span className="poster-team__avatar" aria-hidden="true">
                    {initialsOf(member.name)}
                  </span>
                  <span>
                    <strong>{member.name || "Team member"}</strong>
                    {member.role && <span>{member.role}</span>}
                  </span>
                </li>
              ))}
            </ul>
            <p className="poster-small">{TEAM_NOTE}</p>
          </div>
          <div className="poster-tech">
            <h2 className="poster-h2">Built with</h2>
            <p>{TECH.join(" · ")}</p>
            <p className="poster-small">
              Free, no account, works offline. The camera picture never leaves the device. SignMate is a helper, not an
              interpreter. Facts: {WHO_SOURCE.title}.
            </p>
          </div>
        </footer>
      </article>
    </div>
  );
}
