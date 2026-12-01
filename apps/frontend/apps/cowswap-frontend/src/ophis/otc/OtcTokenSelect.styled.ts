import { MenuButton, MenuPopover } from '@reach/menu-button'
import { steep } from 'ophis/ds'
import styled from 'styled-components/macro'

export const Trigger = styled(MenuButton)`
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 44px;
  width: 100%;
  padding: 8px 12px;
  background: ${({ theme }) => steep(theme).card};
  color: ${({ theme }) => steep(theme).text};
  border: 1px solid ${({ theme }) => steep(theme).cardBorder};
  border-radius: 10px;
  font: inherit;
  font-size: 15px;
  cursor: pointer;
  img {
    width: 24px;
    height: 24px;
    object-fit: contain;
  }
  svg:last-child {
    margin-left: auto;
  }
  &:focus-visible {
    outline: 2px solid currentColor;
    outline-offset: 2px;
  }
`

export const Popup = styled(MenuPopover)`
  position: absolute;
  z-index: 100;
  width: min(260px, calc(100vw - 32px));
  color: ${({ theme }) => steep(theme).text};
  background: ${({ theme }) => steep(theme).card};
  border: 1px solid ${({ theme }) => steep(theme).cardBorder};
  border-radius: 12px;
  box-shadow: 0 8px 24px rgb(0 0 0 / 16%);

  [role='menu'] {
    max-height: min(360px, 42vh);
    overflow: auto;
    overscroll-behavior: contain;
    padding: 4px;
    outline: none;
  }

  [role='menuitemradio'] {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 44px;
    padding: 4px 10px;
    border-radius: 8px;
    cursor: pointer;
    font-size: 14px;
    img {
      object-fit: contain;
    }
    small {
      display: block;
      color: ${({ theme }) => steep(theme).muted};
      font-size: 12px;
    }
    svg:last-child {
      margin-left: auto;
    }
    &[data-selected],
    &:hover {
      background: ${({ theme }) => steep(theme).rowHover};
    }
    &[aria-disabled='true'] {
      opacity: 0.5;
      cursor: default;
    }
  }
`
