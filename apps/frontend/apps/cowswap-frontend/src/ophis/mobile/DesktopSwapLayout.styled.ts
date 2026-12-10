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
  > * {
    min-width: 0;
  }
  &[data-pro]:has(.quote-panel:not(:empty)) {
    max-width: 1360px;
    align-items: stretch;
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
      min-height: min(580px, calc(100dvh - 144px));
    }
    [data-mobile-swap-form] .swp-live:not([data-picker-open]) {
      flex: 1;
    }

    grid-template-columns: minmax(0, 1fr) 420px minmax(0, 1fr);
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
