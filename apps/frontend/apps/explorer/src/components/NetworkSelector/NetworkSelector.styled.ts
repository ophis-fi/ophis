import { Color } from '@cowprotocol/ui'

import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { NavLink } from 'react-router'
import styled from 'styled-components/macro'

export const SelectorContainer = styled.div`
  display: flex;
  align-items: center;
`

export const OptionsContainer = styled.div`
  position: absolute;
  z-index: 2;
  width: min(300px, calc(100vw - 24px));
  right: 12px;
  top: 54px;
  max-height: calc(100dvh - 70px);
  overflow-y: auto;
  background: ${Color.explorer_paperCustom};
  border: 1px solid ${Color.explorer_border};
  box-sizing: border-box;
  border-radius: 6px;
`

export const Option = styled(NavLink)<{ $color: string }>`
  display: flex;
  flex: 1;
  font-weight: 800;
  font-size: 13px;
  line-height: 18px;
  align-items: center;
  letter-spacing: 0.02em;
  padding: 12px 16px;
  text-decoration: none;

  &:hover {
    background: ${Color.explorer_bg};
    text-decoration: none;

    .name {
      color: ${Color.explorer_textSecondary1};
    }
  }

  .name {
    color: ${Color.explorer_textSecondary2};

    &.selected {
      color: ${Color.explorer_textSecondary1};
    }
  }

  .dot {
    width: 8px;
    height: 8px;
    border-radius: 100%;
    margin-right: 9px;
    background: ${({ $color }) => $color};
  }
`

export const NetworkLabel = styled.button`
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border-radius: 999px;
  font-size: 15px;
  cursor: pointer;
  color: #17191c;
`

export const StyledFAIcon = styled(FontAwesomeIcon)`
  color: ${Color.explorer_orange1};
  position: absolute;
  right: 10px;
  font-size: 14px;
`
