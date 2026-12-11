import { ReactNode } from 'react'

import { Info } from 'react-feather'
import styled, { css } from 'styled-components/macro'

import { AssetCheck } from './AssetCheck'

import { useAssetBadgePopover } from '../../hooks/useAssetBadgePopover'
import Popover from '../Popover'

const Badge = styled.span<{ $showLabel?: boolean }>`
  display: inline-flex;
  margin-left: 4px;
  vertical-align: -2px;
  color: #2775ca;
  cursor: help;

  ${({ $showLabel }) =>
    $showLabel &&
    css`
      align-items: center;
      gap: 4px;
      padding: 2px 6px 2px 3px;
      border-radius: 999px;
      background: color-mix(in srgb, currentColor 12%, transparent);
      box-shadow: inset 0 0 0 1px color-mix(in srgb, currentColor 25%, transparent);
      vertical-align: middle;
      white-space: nowrap;
    `}

  &:focus-visible {
    outline: 2px solid currentColor;
    outline-offset: 3px;
    border-radius: ${({ $showLabel }) => ($showLabel ? '999px' : '50%')};
  }
`

const BadgeName = styled.span`
  color: var(--cow-color-text, inherit);
  font-size: 0.75rem;
  font-weight: 600;
  line-height: 1;
`

const SourceLink = styled.a`
  display: inline-block;
  margin-top: 6px;
  color: inherit;
  text-decoration: underline;
  text-underline-offset: 2px;
`

const Description = styled.span`
  display: block;
  max-width: 240px;
  margin-top: 4px;
  font-weight: 400;
  line-height: 1.4;
`

interface AssetBadgeTooltipProps {
  label: string
  description: string
  infoOnly?: boolean
  badgeLabel?: string
  source?: { href: string; label: string }
}

export function AssetBadgeTooltip({
  label,
  description,
  infoOnly,
  badgeLabel,
  source,
}: AssetBadgeTooltipProps): ReactNode {
  const { show, standalone, ref, panel, sourceLink, tooltipId, open, leave, closeUnlessInside } = useAssetBadgePopover()
  return (
    <Popover
      inline
      show={show}
      placement="top"
      content={
        <span ref={panel} onMouseEnter={open} onMouseLeave={leave} onClick={(event) => event.stopPropagation()}>
          <span id={tooltipId} role="tooltip">
            <strong>{label}</strong>
            <Description>{description}</Description>
          </span>
          {source && (
            <SourceLink
              ref={sourceLink}
              href={source.href}
              target="_blank"
              rel="noopener noreferrer"
              onBlur={(event) => closeUnlessInside(event.relatedTarget)}
            >
              {source.label}
            </SourceLink>
          )}
        </span>
      }
    >
      <Badge
        $showLabel={!!badgeLabel}
        title=""
        ref={ref}
        role={standalone ? 'button' : undefined}
        tabIndex={standalone ? 0 : undefined}
        aria-expanded={standalone ? show : undefined}
        onFocus={open}
        onBlur={(event) => closeUnlessInside(event.relatedTarget)}
        onClick={(event) => {
          event.stopPropagation()
          event.preventDefault()
          open()
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' && event.key !== ' ') return
          event.stopPropagation()
          event.preventDefault()
          open()
        }}
        onMouseEnter={open}
        onMouseLeave={leave}
      >
        {infoOnly ? (
          <Info size={14} color="var(--cow-color-text-secondary)" role="img" aria-label={`${label}. ${description}`} />
        ) : (
          <AssetCheck label={`${label}. ${description}`} />
        )}
        {badgeLabel && <BadgeName aria-hidden="true">{badgeLabel}</BadgeName>}
      </Badge>
    </Popover>
  )
}
