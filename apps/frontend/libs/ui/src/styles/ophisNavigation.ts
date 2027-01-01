import styled from 'styled-components/macro'

export { default as logo } from '@cowprotocol/assets/images/logo-icon-cow.svg'

export const Header = styled.header`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  width: 100%;
  min-height: 64px;
  padding: 8px 20px;
  margin: 0 auto;
  background: ${({ theme }) => (theme.darkMode ? theme.background : '#fafafb')};
  --cow-font-family-primary: var(--ophis-font-body, Geist, system-ui, sans-serif);
  font-family: var(--cow-font-family-primary);
  button {
    font-family: inherit;
  }
  :focus-visible {
    outline: 2px solid currentColor;
    outline-offset: 3px;
  }
  > a:any-link {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    color: ${({ theme }) => theme.text};
    text-decoration: none;
    font-size: 15px;
  }
  > nav {
    position: relative;
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 3px;
    margin-inline: auto;
    border: 1px solid ${({ theme }) => (theme.darkMode ? theme.border : '#e8e8ea')};
    border-radius: 24px;
    background: ${({ theme }) => (theme.darkMode ? theme.bg2 : '#f2f2f3')};
  }
  > nav > div {
    gap: inherit;
    padding: 0;
    background: transparent;
  }
  > nav :is(a, [role='link']) {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    white-space: nowrap;
    border: 0;
    border-bottom: 1px solid transparent;
    background: transparent;
    border-radius: 20px;
    color: ${({ theme }) => (theme.darkMode ? theme.text4 : '#686d78')};
    text-decoration: none;
    font-size: 14px;
    min-height: 38px;
    font-weight: 500;
    line-height: 1;
    padding: 8px 12px;
  }
  > nav a[aria-current='page'] {
    color: ${({ theme }) => theme.text};
    background: ${({ theme }) => theme.paper};
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08);
  }
  > nav svg {
    flex: none;
  }
  @media (max-width: 1150px), (pointer: coarse) and (max-height: 500px) {
    flex-wrap: wrap;
    > nav {
      flex: 1 0 100%;
      order: 3;
      justify-content: center;
      gap: 4px;
      margin: 0;
    }
  }
  @media (max-width: 720px), (pointer: coarse) and (max-height: 500px) {
    padding: 8px 12px;
    gap: 4px;
    > nav {
      flex-wrap: wrap;
      gap: 0;
      border: 0;
      background: transparent;
    }
    > nav > div {
      display: contents;
    }
    > nav :is(a, [role='link']) {
      flex-direction: column;
      justify-content: center;
      gap: 3px;
      min-width: 44px;
      min-height: 44px;
      padding: 4px;
      font-size: 12px;
    }
  }
  @media (min-width: 1151px) {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto minmax(390px, 1fr);
    > a {
      justify-self: start;
    }
  }
  @media (max-width: 570px) {
    > a span {
      display: none;
    }
  }
  > a img {
    width: 24px;
    height: 24px;
    filter: ${({ theme }) => (theme.darkMode ? 'invert(1)' : 'none')};
  }
`

export const Unavailable = styled.span.attrs({
  role: 'link',
  tabIndex: 0,
  'aria-disabled': true,
  'aria-description': 'Limit and TWAP orders are unavailable on this network.',
})`
  cursor: not-allowed;
  &&[aria-disabled] {
    color: ${({ theme }) => (theme.darkMode ? '#888d98' : '#858a95')};
  }
  &:is(:hover, :focus)::after {
    content: attr(aria-description);
    position: absolute;
    top: 100%;
    left: 50%;
    transform: translateX(-50%);
    z-index: 10;
    width: max-content;
    max-width: 100%;
    padding: 8px 12px;
    white-space: normal;
    line-height: 1.4;
    border-radius: 8px;
    background: ${({ theme }) => theme.text};
    color: ${({ theme }) => theme.paper};
  }
`

export const ViewModes = styled.div`
  display: inline-flex;
  flex: none;
  padding: 3px;
  background: ${({ theme }) => theme.bg2};
  border-radius: 999px;
  button {
    min-height: 28px;
    padding: 0 12px;
    border: 0;
    border-radius: inherit;
    background: transparent;
    color: ${({ theme }) => theme.text};
    font: inherit;
    font-size: 13px;
    cursor: pointer;
  }
  button[aria-pressed='true'] {
    background: ${({ theme }) => theme.paper};
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08);
  }
`

export const Tools = styled.div`
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 6px;
  min-width: 0;
  [data-solana-connect],
  a[data-solana-account] {
    min-height: 36px;
    width: auto;
    padding: 0 12px;
    border-radius: 999px;
    display: inline-flex;
    align-items: center;
    background: ${({ theme }) => theme.text};
    color: ${({ theme }) => theme.paper};
    font-size: 14px;
    text-decoration: none;
  }
  @media (max-width: 720px) {
    flex: 1 1 auto;
  }
`

export const ThemeButton = styled.button`
  width: 36px;
  height: 36px;
  min-height: 36px;
  display: grid;
  place-items: center;
  border: 0;
  border-radius: 50%;
  background: ${({ theme }) => theme.bg2};
  color: ${({ theme }) => theme.text};
  cursor: pointer;
`

export const NetworkSlot = styled.div`
  &:empty {
    display: none;
  }
  button[aria-haspopup='dialog'] {
    background: ${({ theme }) => theme.bg2};
    border: 0;
    height: 36px;
    min-height: 36px;
    padding: 0 12px;
    font-weight: 500;
    img {
      width: 16px;
      height: 16px;
    }
    svg:last-child {
      display: none;
    }
    @media (max-width: 720px) {
      width: 36px;
      padding: 0 10px;
      div {
        position: absolute;
        width: 1px;
        height: 1px;
        overflow: hidden;
        clip-path: inset(50%);
      }
    }
  }
`
