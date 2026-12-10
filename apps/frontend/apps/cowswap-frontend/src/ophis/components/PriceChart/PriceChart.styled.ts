import styled from 'styled-components/macro'

export const Panel = styled.aside`
  display: flex;
  flex-direction: column;
  width: 100%;
  padding: 8px;
  gap: 6px;
  border-radius: 20px;
  background: ${({ theme }) => theme.paper};
  box-shadow: var(--pro-shell-shadow);
  color: ${({ theme }) => theme.text1};
`

export const ChartCard = styled.div`
  display: flex;
  flex: 1;
  min-height: 0;
  flex-direction: column;
  padding: 16px;
  border-radius: 18px;
  box-shadow: var(--pro-card-shadow);
`

export const Logos = styled.span`
  display: inline-flex;
  vertical-align: middle;
  margin-right: 5px;
  > * + * {
    margin-left: -6px;
  }
`

export const Head = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 10px;
`

export const Symbol = styled.h2`
  margin: 0;
  font-weight: 600;
  font-size: 13.5px;
  letter-spacing: 0.2px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`

export const Price = styled.span`
  font-size: 30px;
  margin: 4px 0 16px;
  font-weight: 600;
  letter-spacing: -0.03em;
  small {
    font-size: 13px;
    font-weight: 500;
    letter-spacing: 0;
    color: ${({ theme }) => theme.success};
  }
  .source {
    display: block;
    font-size: 11px;
    color: ${({ theme }) => theme.text4};
    font-weight: 400;
    letter-spacing: 0;
    white-space: normal;
  }
  .source a {
    color: inherit;
  }
  small[data-negative='true'] {
    color: ${({ theme }) => theme.danger};
  }
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
`

export const Ranges = styled.div`
  margin-left: auto;
  display: flex;
  gap: 2px;
`

export const RangeButton = styled.button<{ active: boolean }>`
  background: ${({ active, theme }) => (active ? theme.bg2 : 'transparent')};
  border: none;
  border-radius: 7px;
  min-height: 28px;
  padding: 3px 6px;
  font-size: 10.5px;
  font-weight: ${({ active }) => (active ? 600 : 400)};
  cursor: pointer;
  color: ${({ theme }) => theme.text1};
  opacity: ${({ active }) => (active ? 1 : 0.5)};

  &:hover {
    opacity: 1;
  }

  /* Visible focus ring: these are the only interactive controls in the rail. */
  &:focus-visible {
    outline: 2px solid ${({ theme }) => theme.text1};
    outline-offset: 1px;
  }
`

/**
 * lightweight-charts writes into this node and sizes itself to the container, so
 * the height must be explicit rather than derived from content.
 */
export const ChartHost = styled.div`
  contain: size;
  width: 100%;
  min-height: 70px;
  flex: 1;
`

export const Placeholder = styled.div`
  display: grid;
  place-items: center;
  color: ${({ theme }) => theme.text4};
  font-size: 13px;
  width: 100%;
  min-height: 70px;
  flex: 1;
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.02);
`

export const Stats = styled.dl`
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px 24px;
  margin: 0;
  padding: 16px;
  border-radius: 18px;
  box-shadow: var(--pro-card-shadow);
  font-size: 13px;
  div {
    display: flex;
    justify-content: space-between;
    gap: 4px;
    flex-wrap: wrap;
  }
  dt {
    color: ${({ theme }) => theme.text4};
  }
  dd {
    margin: 0;
    font-weight: 500;
  }
`
