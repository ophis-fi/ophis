import styled from 'styled-components/macro'

export const Layout = styled.div`
  display: grid;
  align-content: safe center;
  align-items: start;
  justify-content: center;
  width: 100%;
  flex: 1;
  grid-template-columns: minmax(0, 440px);
  gap: 16px;
  padding: 8px 0 16px;
  &:has([data-solana-layout='wide']) {
    grid-template-columns: minmax(0, 1360px);
  }
  > * {
    min-width: 0;
  }
  &[data-pro]:has(.quote-panel:not(:empty)) {
    max-width: 1360px;
    --pro-height: clamp(440px, calc(100dvh - 100px), 600px);
    --pro-shell-shadow: 0 1px 2px #0000000a, 0 12px 40px -12px #00000014;
    --pro-card-shadow: 0 0 0 1px ${({ theme }) => theme.border}, 0 1px 2px #17191c0d, 0 8px 18px -10px #17191c2e;
    align-items: start;
    .history,
    .quote-panel {
      height: var(--pro-height);
      min-height: 0;
    }
    .swap-banners {
      grid-column: 2;
      grid-row: 2;
    }
    .swap-banners:empty {
      display: none;
    }
    .swap-banners a[href$='/rewards'] {
      display: grid;
      grid-template-columns: 1fr auto;
      gap: 2px 12px;
      padding: 8px 16px;
      margin: 0;
    }
    .swap-banners a[href$='/rewards'] strong,
    .swap-banners a[href$='/rewards'] span {
      font-size: 12px;
    }
    .swap-banners a[href$='/rewards'] p,
    .swap-banners a[href$='/rewards'] small {
      grid-column: 1 / -1;
      margin: 0;
      font-size: 11px;
    }
    .swap-banners a[href$='/rewards'] span {
      grid-area: 1 / 2;
      margin: 0;
      padding: 0;
      border: 0;
    }
    .trade-ticket nav[aria-label='Swap privacy mode'] {
      display: none;
    }
    .pro-private {
      display: inline-grid;
    }
    .swp-live .swp-live-card {
      border: 0;
      box-shadow: var(--pro-card-shadow);
    }

    .history,
    .quote-panel {
      display: flex;
      flex-direction: column;
    }
    .history > aside,
    .quote-panel > aside {
      flex: 1;
    }
    .history > p {
      align-content: center;
      flex: 1;
    }
    [data-mobile-swap-form] {
      min-height: var(--pro-height);
      border: 0;
      border-radius: 24px;
      box-shadow: var(--pro-shell-shadow);
    }
    [data-mobile-swap-form] .swp-live:not([data-picker-open]) {
      flex: 1;
    }

    grid-template-columns: minmax(0, 1fr) 420px minmax(0, 1fr);
  }
  .swap-banners:empty {
    display: none;
  }
  .quote-panel:empty,
  &:has(.quote-panel:empty) .history {
    display: none;
  }
  &:has([data-picker-open]) .quote-panel {
    visibility: hidden;
  }
  @media (max-width: 1099px) {
    &[data-pro]:has(.quote-panel:not(:empty)) {
      max-width: 940px;
      grid-template-columns: 420px minmax(0, 1fr);
      .swap-banners {
        grid-column: 1;
      }
    }
  }
`

export const History = styled.div`
  width: 100%;
  & > p {
    padding: 20px;
    margin: 0;
    border: 1px solid ${({ theme }) => theme.border};
    border-radius: 16px;
    background: ${({ theme }) => theme.paper};
    color: ${({ theme }) => theme.text};
  }
  & > aside + p {
    display: none;
  }
`
