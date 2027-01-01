import { Media, SearchInput, UI } from '@cowprotocol/ui'

import { transparentize } from 'color2k'
import styled from 'styled-components/macro'

import {
  ROW_HEIGHT_DESKTOP,
  ROW_HEIGHT_MOBILE,
  NETWORK_ICON_SIZE_MOBILE,
  NETWORK_ICON_SIZE_DESKTOP,
} from './NetworksList.constants'

export const NetworkGrid = styled.div`
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 5px;
  padding: 0 16px 16px;

  > div,
  > p {
    grid-column: 1 / -1;
  }

  @media (max-width: 399px) {
    grid-template-columns: minmax(0, 1fr);
  }
`

export const NetworkSearch = styled.div`
  display: flex;
  align-self: stretch;
  flex-shrink: 0;
  margin: 12px 16px;
  padding-inline-start: 12px;
  border-radius: var(--ophis-radius-md, 8px);
  background: var(${UI.COLOR_PAPER_DARKER});

  svg {
    flex-shrink: 0;
  }

  &:focus-within {
    outline: 2px solid var(${UI.COLOR_PRIMARY});
    outline-offset: 2px;
  }
`

export const NetworkSearchInput = styled(SearchInput)`
  min-width: 0;
  min-height: 44px;
  padding-inline-start: 10px;

  /* The whole search control carries the focus ring, including its icon. */
  &:focus-visible {
    outline: none;
  }

  &:focus::placeholder {
    color: inherit;
  }
`

export const Logo = styled.img`
  --size: ${NETWORK_ICON_SIZE_DESKTOP};
  width: var(--size);
  height: var(--size);
  flex-shrink: 0;

  ${Media.upToMedium()} {
    --size: ${NETWORK_ICON_SIZE_MOBILE};
  }
`

export const NetworkLabel = styled.div`
  flex: 1 1 auto;
  margin: 0 4px 0 8px;
  font-size: 15px;

  small {
    display: block;
    margin-top: 2px;
    font-size: 12px;
    line-height: 1.25;
    color: var(${UI.COLOR_TEXT_OPACITY_70});
  }

  ${Media.upToMedium()} {
    font-weight: 500;
    font-size: 16px;
  }
`

// Ophis: chain rows get a 12px radius (matches Ophis chip rhythm)
// and a saffron-tinted active background instead of the cowswap blue
// `theme.bg2`. Active row uses COLOR_PRIMARY_OPACITY_10 so the
// selected chain reads as "lit by the brand".
export const FlyoutRow = styled.button<{ $active: boolean }>`
  align-items: center;
  background-color: ${({ $active }) => ($active ? `var(${UI.COLOR_PRIMARY_OPACITY_10})` : 'transparent')};
  border-radius: 12px;
  border: 1px solid ${({ $active }) => ($active ? `var(${UI.COLOR_PRIMARY_OPACITY_25})` : 'transparent')};
  cursor: pointer;
  display: flex;
  font-weight: 500;
  justify-content: space-between;
  padding: 8px 10px;
  text-align: left;
  width: 100%;
  color: ${({ $active }) => ($active ? `var(${UI.COLOR_PRIMARY})` : `var(${UI.COLOR_TEXT})`)};
  appearance: none;

  &:hover {
    color: ${({ $active, theme }) => ($active ? `var(${UI.COLOR_PRIMARY})` : theme.text1)};
    background: ${({ theme, $active }) =>
      $active ? `var(${UI.COLOR_PRIMARY_OPACITY_25})` : transparentize(theme.text, 0.9)};
    border-color: ${({ $active }) => ($active ? `var(${UI.COLOR_PRIMARY})` : 'transparent')};
  }

  &:focus-visible {
    outline: 2px solid var(${UI.COLOR_PRIMARY});
    outline-offset: 2px;
  }

  ${Media.MediumAndUp()} {
    min-height: ${ROW_HEIGHT_DESKTOP};
  }

  ${Media.upToMedium()} {
    min-height: ${ROW_HEIGHT_MOBILE};
  }

  @media (min-width: 400px) and (max-width: 459px) {
    padding-inline: 4px;

    ${Logo} {
      --size: ${NETWORK_ICON_SIZE_DESKTOP};
    }
  }

  transition:
    background 0.16s ease-in-out,
    border-color 0.16s ease-in-out;
`

// Active-row dot: brand coral when selected, muted lavender-grey when
// idle — matches the dark cosmic palette.
export const FlyoutRowActiveIndicator = styled.div<{ $active: boolean }>`
  background-color: ${({ $active }) => ($active ? `var(${UI.COLOR_PRIMARY})` : 'rgba(168, 162, 184, 0.6)')};
  box-shadow: ${({ $active }) => ($active ? `0 0 0 3px var(${UI.COLOR_PRIMARY_OPACITY_25})` : 'none')};
  border-radius: 50%;
  height: 8px;
  width: 8px;
  transition:
    background-color 0.16s ease-in-out,
    box-shadow 0.16s ease-in-out;
`

// Ophis: active chain always at the top of the list (mobile and
// desktop) — users want to see what they're currently on, not hunt
// through an alphabetical list to find it.
export const ActiveRowWrapper = styled.div`
  background-color: var(${UI.COLOR_PAPER_DARKER});
  border-radius: 12px;
  border: 1px solid var(${UI.COLOR_PAPER_DARKEST});
  width: 100%;
  padding: 8px;
  margin: 12px 0;
  order: -1;

  ${Media.upToMedium()} {
    padding: 0;
  }
`
