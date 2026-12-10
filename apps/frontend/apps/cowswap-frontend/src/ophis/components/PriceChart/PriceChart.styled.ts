import styled from 'styled-components/macro'

export const Panel = styled.aside`
  display: flex;
  flex-direction: column;
  width: 100%;
  padding: 16px;
  border-radius: 20px;
  background: ${({ theme }) => theme.paper};
  border: 1px solid ${({ theme }) => theme.border};
  color: ${({ theme }) => theme.text1};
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
  font-size: 28px;
  margin: 4px 0 16px;
  font-weight: 500;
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
  border-radius: 999px;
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
  min-height: 220px;
  flex: 1;
`

export const Placeholder = styled.div`
  width: 100%;
  min-height: 220px;
  flex: 1;
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.02);
`

export const Stats = styled.dl`
  display: flex;
  flex-wrap: wrap;
  gap: 12px 24px;
  margin: 8px 0 0;
  padding: 12px 0 0;
  border-top: 1px solid ${({ theme }) => theme.border};
  font-size: 12px;
  div {
    display: flex;
    align-items: baseline;
    gap: 8px;
  }
  dt {
    color: ${({ theme }) => theme.text4};
  }
  dd {
    margin: 0;
    font-weight: 600;
  }
`
