/**
 * Home page illustration (design P1, 11 Dec 2026): a student's learning board
 * on an easel, a report card with good grades and a medal, gently animated.
 * Shapes and animations are copied from design-reference P1-Home.html; colours
 * come from the theme tokens and the words inside follow the EN/ID switch.
 * The animations stop for people who ask for reduced motion (see the CSS).
 */
import { useI18n } from '../../lib/i18n';
import './HomeIllustration.css';

const c = (token: string) => `var(--color-${token})`;
const FONT = "'Plus Jakarta Sans', sans-serif";
const STAR = 'M12 2l2.2 7.8L22 12l-7.8 2.2L12 22l-2.2-7.8L2 12l7.8-2.2z';

export function HomeIllustration({ className }: { className?: string }) {
  const { t } = useI18n();
  const subjects = [
    { y: 201, label: t('home_illuMath'), bar: 52 },
    { y: 223, label: t('home_illuScience'), bar: 44 },
    { y: 245, label: t('home_illuEnglish'), bar: 58 },
    { y: 267, label: t('home_illuArt'), bar: 36 },
  ];
  const grades = [
    { cls: 'rc-g1', y: 188, bg: 'tone-teal', fg: 'on-tone-teal', text: 'A', size: 10 },
    { cls: 'rc-g2', y: 210, bg: 'tone-amber', fg: 'on-tone-amber', text: 'A', size: 10 },
    { cls: 'rc-g3', y: 232, bg: 'tone-violet', fg: 'on-tone-violet', text: 'B+', size: 9 },
    { cls: 'rc-g4', y: 254, bg: 'tone-green', fg: 'on-tone-green', text: 'A', size: 10 },
  ];

  return (
    <div className={className ?? 'relative h-[327px]'}>
      <svg
        viewBox="30 60 298 250"
        role="img"
        aria-label={t('home_illuAlt')}
        className="absolute inset-0 block size-full overflow-visible"
      >
        <circle cx="179" cy="176" r="140" fill={c('hero-circle')} />
        <circle cx="179" cy="176" r="190" fill="none" stroke={c('hero-circle')} strokeWidth="2" opacity="0.6" />
        <path className="rc-tw1" d={STAR} transform="translate(300 98) scale(0.8)" fill={c('highlight')} />
        <path className="rc-tw2" d={STAR} transform="translate(150 66) scale(0.6)" fill={c('surface')} />
        <path className="rc-tw3" d={STAR} transform="translate(40 232) scale(0.55)" fill={c('illu-sky')} />

        {/* presentation easel: the student's learning board */}
        <g>
          <path d="M78 186 L58 304 M150 186 L170 304 M114 186 L114 304" stroke={c('navy')} strokeWidth="6" strokeLinecap="round" />
          <rect x="48" y="92" width="132" height="100" rx="6" fill={c('surface')} />
          <rect x="48" y="92" width="132" height="22" rx="6" fill={c('highlight')} />
          <rect x="48" y="106" width="132" height="8" fill={c('highlight')} />
          <text x="114" y="107" textAnchor="middle" fontSize="9" fontWeight="800" fill={c('illu-ink')} letterSpacing="0.8" fontFamily={FONT}>
            {t('home_illuBoard')}
          </text>
          <path d="M62 178 H166" stroke={c('border-strong')} strokeWidth="2" />
          <rect className="rc-bar1" x="70" y="146" width="16" height="32" rx="3" fill={c('illu-sky')} />
          <rect className="rc-bar2" x="94" y="134" width="16" height="44" rx="3" fill={c('hero-circle')} />
          <rect className="rc-bar3" x="118" y="124" width="16" height="54" rx="3" fill={c('action')} />
          <rect className="rc-bar4" x="142" y="138" width="16" height="40" rx="3" fill={c('live')} />
          <path
            className="rc-line"
            d="M78 140 L102 128 L126 116 L150 130"
            fill="none"
            stroke={c('confetti-red')}
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeDasharray="90"
            strokeDashoffset="0"
          />
          <rect x="94" y="188" width="40" height="6" rx="3" fill={c('navy')} />
        </g>

        {/* report card */}
        <g className="rc-paper">
          <g transform="rotate(5 230 210)">
            <rect x="162" y="120" width="128" height="172" rx="10" fill={c('navy')} opacity="0.18" transform="translate(4 6)" />
            <rect x="162" y="120" width="128" height="172" rx="10" fill={c('surface')} />
            <path d="M162 130 a10 10 0 0 1 10 -10 h108 a10 10 0 0 1 10 10 v18 h-128 z" fill={c('action')} />
            <text x="226" y="138" textAnchor="middle" fontSize="10" fontWeight="800" fill={c('on-primary')} letterSpacing="1" fontFamily={FONT}>
              {t('home_illuCard')}
            </text>
            <circle cx="182" cy="166" r="10" fill={c('tone-blue')} />
            <path d="M176 172 a6 6 0 0 1 12 0 z M182 159 a4 4 0 1 1 0 8 a4 4 0 1 1 0 -8z" fill={c('action')} />
            <rect x="198" y="160" width="58" height="5" rx="2.5" fill={c('foreground')} />
            <rect x="198" y="170" width="36" height="4" rx="2" fill={c('border-strong')} />
            {subjects.map((s) => (
              <g key={s.y}>
                <text x="176" y={s.y} fontSize="9" fontWeight="700" fill={c('muted-foreground')} fontFamily={FONT}>
                  {s.label}
                </text>
                <rect x="176" y={s.y + 4} width={s.bar} height="3" rx="1.5" fill={c('border')} />
              </g>
            ))}
            {grades.map((g) => (
              <g key={g.cls} className={g.cls}>
                <rect x="248" y={g.y} width="26" height="18" rx="5" fill={c(g.bg)} />
                <text x="261" y={g.y + 13} textAnchor="middle" fontSize={g.size} fontWeight="800" fill={c(g.fg)} fontFamily={FONT}>
                  {g.text}
                </text>
              </g>
            ))}
          </g>
        </g>

        {/* medal */}
        <g className="rc-check">
          <path d="M282 266 L276 296 L286 290 L292 299 L296 270 Z" fill={c('confetti-red')} />
          <path d="M300 266 L306 296 L296 290 L290 299 L286 270 Z" fill={c('illu-ribbon')} />
          <circle cx="291" cy="262" r="16" fill={c('highlight')} stroke={c('surface')} strokeWidth="3" />
          <path d="m291 253 2.6 5.4 5.9.9-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9-4.3-4.1 5.9-.9z" fill={c('surface')} />
        </g>

        {/* pencil */}
        <g transform="rotate(-35 70 250)">
          <rect x="40" y="244" width="64" height="12" rx="2" fill={c('highlight')} />
          <rect x="40" y="244" width="10" height="12" rx="2" fill={c('confetti-red')} />
          <path d="M104 244 L118 250 L104 256 Z" fill={c('illu-wood')} />
          <path d="M113 248 L118 250 L113 252 Z" fill={c('foreground')} />
        </g>

        <g className="rc-b1">
          <path d="m60 74 2.6 5.4 5.9.9-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9-4.3-4.1 5.9-.9z" fill={c('highlight')} />
        </g>
        <g className="rc-b2">
          <path
            transform="translate(40 -6)"
            d="M242 101 C232 94 230 87 235 83.5 C238.5 81 241.5 82.5 242 85 C242.5 82.5 245.5 81 249 83.5 C254 87 252 94 242 101 Z"
            fill={c('confetti-red')}
          />
        </g>
      </svg>
    </div>
  );
}
