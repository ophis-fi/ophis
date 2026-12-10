import { createGlobalStyle } from 'styled-components/macro'

export const MobileSwapGlobalStyle = createGlobalStyle`
  :root {
    --ophis-font-display: var(--ophis-font-body);
    --cow-font-family-primary: var(--ophis-font-body);
    --ophis-radius-xl: 16px;
    --ophis-space-3: 20px;
    --ophis-trade-face-height: 116px;
    --ophis-trade-radius: 12px;
    --ophis-trade-surface: ${({ theme }) => theme.bg2};
    --ophis-trade-border: transparent;
    color-scheme: ${({ theme }) => (theme.darkMode ? 'dark' : 'light')};
  }
  html, body { background: ${({ theme }) => theme.background}; color: ${({ theme }) => theme.text}; }
  body, input, button, textarea {
    font-family: var(--ophis-font-body);
    font-variant-numeric: lining-nums tabular-nums;
  }
  button { min-height: 44px; }
  .swp-live .swp-live-face .open-currency-select-button { background: ${({ theme }) => theme.paper}; }
  .swp-live-face #input-currency-input, .swp-live-face #output-currency-input { padding: 12px 14px; }
  :focus-visible { outline: 2px solid ${({ theme }) => theme.text}; outline-offset: 3px; }
  @media (prefers-reduced-motion: reduce) {
    *, *::before, *::after { animation: none !important; transition: none !important; scroll-behavior: auto !important; }
  }
`
