import { createGlobalStyle } from 'styled-components/macro'

export const MobileSwapGlobalStyle = createGlobalStyle`
  :root {
    --ophis-font-display: var(--ophis-font-body);
    --cow-font-family-primary: var(--ophis-font-body);
    --ophis-radius-xl: 16px;
    --ophis-space-3: 20px;
    --ophis-trade-face-height: 116px;
    --ophis-trade-radius: 18px;
    --ophis-trade-surface: ${({ theme }) => theme.paper};
    --ophis-trade-border: transparent;
    color-scheme: ${({ theme }) => (theme.darkMode ? 'dark' : 'light')};
  }
  html, body { background: ${({ theme }) => theme.background}; color: ${({ theme }) => theme.text}; }
  body, input, button, textarea {
    font-family: var(--ophis-font-body);
    font-variant-numeric: lining-nums tabular-nums;
  }
  button { min-height: 44px; }
  .swp-live-card { border: 1px solid ${({ theme }) => theme.border}; box-shadow: 0 2px 6px rgba(0,0,0,.05); }
  .swp-live .swp-live-face .open-currency-select-button { background: ${({ theme }) => theme.paper}; border: 1px solid ${({ theme }) => theme.border}; }
  .swp-live .swp-flip { border: 3px solid ${({ theme }) => theme.paper}; border-radius: 12px; color: ${({ theme }) => theme.text}; background: ${({ theme }) => theme.bg2}; }
  .swp-live .swp-flip svg { display: none; }
  .swp-live .swp-flip::after { content: ''; width: 16px; height: 16px; background: currentColor; mask: url('/ophis-icon-mono-dark.svg') center/contain no-repeat; }
  body:has(.swp-live[data-picker-open]) [data-swap-network] { visibility: hidden; }
  .swp-live-face #input-currency-input, .swp-live-face #output-currency-input { padding: 12px 14px; }
  :focus-visible { outline: 2px solid ${({ theme }) => theme.text}; outline-offset: 3px; }
  @media (prefers-reduced-motion: reduce) {
    *, *::before, *::after { animation: none !important; transition: none !important; scroll-behavior: auto !important; }
  }
`
