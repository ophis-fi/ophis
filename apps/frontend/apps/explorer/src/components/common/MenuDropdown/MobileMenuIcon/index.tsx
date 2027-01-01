import React from 'react'

import { Command } from '@cowprotocol/types'
import { Color, OphisNavigation } from '@cowprotocol/ui'

import styled, { css, FlattenSimpleInterpolation } from 'styled-components/macro'

const Wrapper = styled(OphisNavigation.IconButton)<{ isMobileMenuOpen: boolean }>`
  z-index: 102;
  position: relative;

  span {
    background-color: ${Color.explorer_textSecondary};
    border-radius: 0.3rem;
    height: 0.2rem;
    position: absolute;
    transition: all 0.15s cubic-bezier(0.8, 0.5, 0.2, 1.4);
    width: 18px;
    margin: auto;
  }

  span:nth-child(1) {
    left: 9px;
    top: 11px;
    ${({ isMobileMenuOpen }): FlattenSimpleInterpolation | null =>
      isMobileMenuOpen
        ? css`
            transform: rotate(45deg);
            top: 50%;
            bottom: 50%;
          `
        : null}
  }

  span:nth-child(2) {
    left: 9px;
    opacity: 1;
    top: 50%;
    bottom: 50%;
    ${({ isMobileMenuOpen }): FlattenSimpleInterpolation | null =>
      isMobileMenuOpen
        ? css`
            opacity: 0;
          `
        : null}
  }

  span:nth-child(3) {
    bottom: 11px;
    left: 9px;
    width: 14px;
    ${({ isMobileMenuOpen }): FlattenSimpleInterpolation | null =>
      isMobileMenuOpen
        ? css`
            transform: rotate(-45deg);
            top: 50%;
            bottom: 50%;
            width: 18px;
          `
        : null}
  }
`
interface IconProps {
  isMobileMenuOpen: boolean
  onClick?: Command
}

export default function MobileMenuIcon(params: IconProps): React.ReactNode {
  return (
    <Wrapper type="button" aria-label="Explorer menu" aria-expanded={params.isMobileMenuOpen} {...params}>
      <span></span>
      <span></span>
      <span></span>
    </Wrapper>
  )
}
