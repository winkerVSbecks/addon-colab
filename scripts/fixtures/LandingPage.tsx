// Edited by scripts/check-collection-agent-presence.mjs, which puts it back: keep the quote's first words.
import React from 'react';

import './landing-page.css';

export function LandingPage() {
  return (
    <main className="landing">
      <header className="hero">
        <h1>Plan the week in minutes</h1>
        <p>One board for the whole team, from first idea to launch.</p>
        <a href="#pricing">Start for free</a>
      </header>
      <section className="features">
        <h2>Everything in one place</h2>
        <ul>
          <li>Boards that sort themselves</li>
          <li>Notes next to the work</li>
          <li>A calendar that keeps up</li>
        </ul>
      </section>
      <section className="proof">
        <blockquote>We ship twice as fast, and nobody asks for a status update.</blockquote>
      </section>
      <section className="pricing" id="pricing">
        <h2>Pricing</h2>
        <div className="plan plan-solo">Solo, free</div>
        <div className="plan plan-team">Team, $8 a month</div>
      </section>
      <footer>Made for small teams</footer>
    </main>
  );
}
