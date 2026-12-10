import { Media, UI } from '@cowprotocol/ui'

import styled from 'styled-components/macro'

export const Wrapper = styled.div<{ active: boolean; $standalone?: boolean }>`
  min-width: 0;
  display: flex;
  flex-direction: row;
  align-items: center;
  white-space: nowrap;
  cursor: pointer;
  background: ${({ active }) => (active ? `var(${UI.COLOR_PAPER_DARKER})` : `var(${UI.COLOR_PAPER})`)};
  border-radius: 28px;
  border: none;
  transition: border var(${UI.ANIMATION_DURATION}) ease-in-out;
  pointer-events: auto;
  width: auto;
  height: 100%;

  ${({ theme, $standalone }) =>
    $standalone &&
    `
    background: transparent;
    gap: 6px;
    & > div:has(#connect-wallet), & > div:has(#web3-status-connected) { border: 0; }
    #connect-wallet, #web3-status-connected {
      min-height: 36px;
      height: 36px;
      padding: 0 12px;
      border: 0;
      background: ${theme.text};
      color: ${theme.paper};
    }
    #connect-wallet p, #web3-status-connected p { font-size: 14px; }
  `}

  ${Media.upToMedium()} {
    height: 100%;
  }

  ${({ theme }) =>
    theme.isWidget &&
    `
    background-color: transparent;
    margin: 0 20px 0 auto!important;
    border: 0!important;
  `}
`
