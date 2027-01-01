import { OphisNavigation } from '@cowprotocol/ui'

import styled from 'styled-components/macro'

export const { Header, NetworkSlot, logo, IconButton: ThemeButton } = OphisNavigation

export const ViewModes = styled.div`
  display: inline-flex;
  flex: none;
  padding: 3px;
  background: ${({ theme }) => theme.bg2};
  border-radius: 999px;
  button {
    min-height: 28px;
    padding: 0 min(2vw, 8px);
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

export const Tools = styled(OphisNavigation.Tools)`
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
`
