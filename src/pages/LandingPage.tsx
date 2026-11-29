import React, { useState } from 'react';
import {
  Archive,
  ArrowRight,
  Check,
  Film,
  KeyRound,
  Lock,
  Search,
  Shield,
  ShieldAlert,
  UserRound,
} from 'lucide-react';
import heroImage from '../assets/images/rooh_browser_gateway_hero_1795885343675.jpg';

interface LandingPageProps {
  onOpenAuth: (mode?: 'login' | 'register', targetTab?: 'vault') => void;
  onGuestSession: () => Promise<void>;
  guestBusy: boolean;
  guestError?: string | null;
}

const NAV_LINKS = [
  { href: '#cloud-vault', label: 'Cloud Vault' },
  { href: '#zip-engine', label: 'ROOH ZIP' },
  { href: '#universal-player', label: 'Universal Player' },
  { href: '#limitations', label: 'Zero-IP Policy' },
];

const FEATURES = [
  {
    id: 'cloud-vault-card',
    icon: Lock,
    title: 'Zero-Knowledge Vault',
    body: 'Separate ROOH Encryption Identity via Argon2id. Every file uses a unique DEK and 4 KB padding — the server stores opaque IDs only.',
  },
  {
    id: 'zip-engine',
    icon: Archive,
    title: 'ROOH ZIP Engine',
    body: 'Local safe extraction up to 2 GB with path-traversal & ZIP-bomb blocks, per-file encryption, .rooh.zip export and offline restoration.',
  },
  {
    id: 'universal-player',
    icon: Film,
    title: 'Universal Player & Sealing',
    body: 'Cloud-proxied embeds, MP4/HLS streams, and offline .rooh.enc sealing with local ROOH Key decryption.',
  },
  {
    id: 'search-guard',
    icon: Search,
    title: 'ROOH SEARCH & GUARD',
    body: 'No-log privacy search paired with device management, ECDSA passkeys and instant session termination.',
  },
];

const SPECS = [
  { label: 'Vault Cipher', value: 'XChaCha20 + Argon2id' },
  { label: 'Telemetry', value: 'Zero IP · Zero Query Logs' },
  { label: 'Privacy', value: 'Masked Blobs · ROOH Key' },
];

const BOUNDARIES = [
  {
    title: 'Vault Zero-Knowledge Guarantee',
    body: 'Filenames, extensions, MIME types, folder trees and payloads are encrypted on your device before reaching the backend API.',
  },
  {
    title: 'Cloud Embed & Sealing Scope',
    body: 'Media streams resolve through cloud-proxied embeds and can be sealed into offline .rooh.enc packages playable only with your ROOH Key.',
  },
];

export const LandingPage: React.FC<LandingPageProps> = ({
  onOpenAuth,
  onGuestSession,
  guestBusy,
  guestError,
}) => {
  const [heroImgFailed, setHeroImgFailed] = useState(false);

  return (
    <div className="min-h-screen bg-canvas text-zinc-100 flex flex-col overflow-x-hidden">
      <header className="w-full border-b border-line bg-canvas/80 backdrop-blur-md sticky top-0 z-30 pt-[env(safe-area-inset-top)]">
        <div className="max-w-[1240px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <a
            href="#top"
            className="flex items-center gap-2.5 font-display font-bold tracking-tight text-white whitespace-nowrap shrink-0"
          >
            <span className="size-8 rounded-lg bg-brand/10 ring-1 ring-brand/30 flex items-center justify-center text-brand">
              <Shield className="size-4" aria-hidden="true" />
            </span>
            <span className="text-[15px] sm:text-base">ROOH CLOUD</span>
          </a>

          <nav aria-label="Primary" className="hidden md:flex items-center gap-1 text-sm text-zinc-400">
            {NAV_LINKS.map((link) => (
              <a
                key={link.href}
                href={link.href}
                className="px-3 py-2 rounded-md hover:text-white hover:bg-white/5 transition-colors whitespace-nowrap"
              >
                {link.label}
              </a>
            ))}
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onOpenAuth('login', 'vault')}
              className="hidden sm:inline-flex px-3.5 py-2 rounded-lg text-sm font-medium text-zinc-300 hover:text-white hover:bg-white/5 transition-colors whitespace-nowrap"
            >
              Sign in
            </button>
            <button
              type="button"
              onClick={() => onOpenAuth('register', 'vault')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-brand hover:bg-brand-strong text-brand-ink font-semibold text-sm transition-colors whitespace-nowrap"
            >
              <span className="sm:hidden">Get started</span>
              <span className="hidden sm:inline">Create ROOH ID</span>
              <ArrowRight className="size-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      </header>

      <main id="top" className="flex-1">
        <section className="relative">
          <div className="absolute inset-0 bg-grid pointer-events-none" aria-hidden="true" />
          <div
            className="absolute -top-40 left-1/2 -translate-x-1/2 w-[900px] h-[500px] rounded-full bg-brand/10 blur-[120px] pointer-events-none"
            aria-hidden="true"
          />

          <div className="relative max-w-[1240px] mx-auto px-4 sm:px-6 pt-12 pb-16 lg:pt-20 lg:pb-24">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-14 items-center">
              <div className="lg:col-span-6 flex flex-col">
                <div className="inline-flex self-start items-center gap-2 rounded-full border border-line-strong bg-surface/80 px-3 py-1 text-xs font-mono text-zinc-400">
                  <span className="size-1.5 rounded-full bg-brand" aria-hidden="true" />
                  <span className="text-brand">ROOH EMPIRE</span>
                  <span aria-hidden="true">/</span>
                  <span>Cloud V1.0</span>
                </div>

                <h1 className="mt-6 font-display font-bold tracking-tight text-white text-4xl sm:text-6xl leading-[1.05] text-balance">
                  Your digital world{' '}
                  <span className="text-brand">belongs to you.</span>
                </h1>

                <p className="mt-6 text-base sm:text-lg text-zinc-400 leading-relaxed max-w-xl text-pretty">
                  Zero-knowledge encrypted cloud storage powered by Argon2id &amp; XChaCha20-Poly1305,
                  bidirectional ROOH ZIP archive encryption and an inline universal media player — all
                  under your own ROOH ID.
                </p>

                <div className="mt-8 flex flex-col sm:flex-row sm:flex-wrap gap-3">
                  <button
                    type="button"
                    onClick={() => onOpenAuth('register', 'vault')}
                    className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-lg bg-brand hover:bg-brand-strong text-brand-ink font-semibold text-sm transition-colors shadow-[0_0_0_1px_rgb(52_211_153/0.4),0_8px_30px_-8px_rgb(52_211_153/0.5)]"
                  >
                    <Lock className="size-4" aria-hidden="true" />
                    Create ROOH ID
                    <ArrowRight className="size-4" aria-hidden="true" />
                  </button>

                  <button
                    type="button"
                    onClick={() => onOpenAuth('login', 'vault')}
                    className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-lg border border-line-strong bg-surface hover:bg-surface-raised text-zinc-200 font-medium text-sm transition-colors"
                  >
                    <KeyRound className="size-4 text-brand" aria-hidden="true" />
                    Sign in
                  </button>

                  <button
                    type="button"
                    onClick={() => onGuestSession()}
                    disabled={guestBusy}
                    aria-busy={guestBusy}
                    className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-lg text-zinc-400 hover:text-white font-medium text-sm transition-colors disabled:opacity-60 disabled:cursor-wait"
                  >
                    <UserRound className="size-4" aria-hidden="true" />
                    {guestBusy ? 'Opening guest session…' : 'Try as guest'}
                  </button>
                </div>

                {guestError && (
                  <p role="alert" className="mt-3 text-sm text-red-400">
                    {guestError}
                  </p>
                )}

                <dl className="mt-10 grid grid-cols-1 sm:grid-cols-3 gap-px rounded-xl overflow-hidden border border-line bg-line">
                  {SPECS.map((spec) => (
                    <div key={spec.label} className="bg-surface px-4 py-3">
                      <dt className="text-[11px] uppercase tracking-wider text-zinc-500">{spec.label}</dt>
                      <dd className="mt-1 text-sm font-medium text-zinc-200">{spec.value}</dd>
                    </div>
                  ))}
                </dl>
              </div>

              <div className="lg:col-span-6">
                <div className="relative rounded-2xl p-px bg-gradient-to-b from-brand/40 via-line to-line">
                  <div className="relative aspect-[4/3] w-full rounded-[15px] overflow-hidden bg-surface flex items-center justify-center">
                    {!heroImgFailed ? (
                      <img
                        src={heroImage}
                        alt="Server corridor representing the ROOH CLOUD isolated cryptographic suite"
                        onError={() => setHeroImgFailed(true)}
                        className="absolute inset-0 w-full h-full object-cover"
                      />
                    ) : (
                      <div className="p-8 text-center">
                        <Shield className="size-10 text-brand mx-auto mb-3" aria-hidden="true" />
                        <div className="font-display font-semibold text-zinc-200">
                          ROOH CLOUD Cryptographic Vault
                        </div>
                      </div>
                    )}
                    <div className="absolute inset-x-3 bottom-3 rounded-lg border border-white/10 bg-black/60 backdrop-blur-md px-3 py-2.5">
                      <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono text-zinc-300">
                        {['Zero-knowledge storage', 'ROOH ZIP engine', 'Universal player'].map((item) => (
                          <li key={item} className="flex items-center gap-1.5">
                            <Check className="size-3 text-brand" aria-hidden="true" />
                            {item}
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section id="cloud-vault" className="border-t border-line py-16 sm:py-24 scroll-mt-16">
          <div className="max-w-[1240px] mx-auto px-4 sm:px-6">
            <div className="max-w-2xl mb-12">
              <p className="text-xs font-mono text-brand">01 — Architecture</p>
              <h2 className="mt-3 font-display text-3xl sm:text-4xl font-bold tracking-tight text-white text-balance">
                One unified, encrypted workspace
              </h2>
              <p className="mt-4 text-base text-zinc-400 leading-relaxed">
                Files are encrypted before leaving your device, with 1 TB Cloud Vault capacity, the ROOH
                ZIP Engine and inline encrypted media streaming.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {FEATURES.map(({ id, icon: Icon, title, body }) => (
                <article
                  key={id}
                  id={id}
                  className="group scroll-mt-20 p-6 rounded-xl border border-line bg-surface hover:border-brand/40 hover:bg-surface-raised transition-colors"
                >
                  <span className="size-10 rounded-lg bg-brand/10 ring-1 ring-brand/20 flex items-center justify-center text-brand">
                    <Icon className="size-5" aria-hidden="true" />
                  </span>
                  <h3 className="mt-5 font-display font-semibold text-white">{title}</h3>
                  <p className="mt-2 text-sm text-zinc-400 leading-relaxed">{body}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section id="limitations" className="border-t border-line py-16 sm:py-24 bg-surface/40 scroll-mt-16">
          <div className="max-w-[1240px] mx-auto px-4 sm:px-6">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
              <div className="lg:col-span-5">
                <p className="flex items-center gap-2 text-xs font-mono text-amber-400">
                  <ShieldAlert className="size-4" aria-hidden="true" />
                  02 — Trust separation
                </p>
                <h2 className="mt-3 font-display text-3xl sm:text-4xl font-bold tracking-tight text-white text-balance">
                  Clear security boundaries
                </h2>
                <p className="mt-4 text-base text-zinc-400 leading-relaxed">
                  ROOH ID authentication opens your workspace session, but never unlocks your Cloud
                  Vault Master Key.
                </p>
              </div>

              <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-4">
                {BOUNDARIES.map((item) => (
                  <div key={item.title} className="p-6 rounded-xl border border-line bg-canvas">
                    <div className="flex items-center gap-2 font-semibold text-white">
                      <Check className="size-4 text-brand shrink-0" aria-hidden="true" />
                      {item.title}
                    </div>
                    <p className="mt-2 text-sm text-zinc-400 leading-relaxed">{item.body}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-line py-8 px-4 sm:px-6 pb-[max(2rem,env(safe-area-inset-bottom))]">
        <div className="max-w-[1240px] mx-auto flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 text-xs text-zinc-500">
          <div>ROOH CLOUD V1.0 · ROOH EMPIRE · Founder: kaptirooh</div>
          <div>&ldquo;Your files. Your identity. Your keys. Your ROOH.&rdquo;</div>
        </div>
      </footer>
    </div>
  );
};
