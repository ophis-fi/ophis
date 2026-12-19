import { UI } from '@cowprotocol/ui'

import styled from 'styled-components/macro'

export const Asset = styled.button`
  display: flex;
  align-items: center;
  width: 100%;
  gap: 12px;
  padding: 12px 16px;
  border: none;
  border-radius: 12px;
  text-align: left;
  background: transparent;
  color: var(${UI.COLOR_TEXT});
  cursor: pointer;
  font: inherit;

  &:hover,
  &[aria-pressed='true'] {
    background: var(${UI.COLOR_PAPER_DARKER});
  }
  > span {
    display: grid;
    gap: 3px;
    flex: 1;
  }
  strong {
    display: flex;
    align-items: center;
    gap: 4px;
    font-size: 16px;
  }
  small {
    color: var(${UI.COLOR_TEXT_OPACITY_70});
    font-size: 14px;
  }
`
