import styled from 'styled-components/macro'

export const Details = styled.div`
  width: 100%;
  padding: 12px 14px;
  border: 1px solid color-mix(in srgb, currentColor 12%, transparent);
  border-radius: 16px;
  color: ${({ theme }) => theme.text1};
  font-size: 14px;
  font-variant-numeric: tabular-nums;
  line-height: 1.4;

  small {
    display: block;
    margin-top: 4px;
    font-size: 13px;
    color: ${({ theme }) => theme.text4};
  }
`

export const Row = styled.div`
  position: relative;
  display: flex;
  flex-wrap: wrap;
  padding-right: 50px;
  align-items: center;
  column-gap: 8px;
  small {
    width: 100%;
    padding-left: 29px;
    margin-top: 2px;
  }
  > span {
    display: flex;
  }
`

export const InfoButton = styled.button`
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 44px;
  padding: 4px;
  margin: -12px -4px;
  border: 0;
  background: transparent;
  color: inherit;
  cursor: help;
  &:focus-visible {
    outline: 2px solid currentColor;
    border-radius: 50%;
  }
`

export const Label = styled.label`
  display: flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  font-size: 15px;
  > span:last-child {
    position: absolute;
    right: 0;
    top: 50%;
    transform: translateY(-50%);
  }
  &:has(:focus-visible) {
    outline: 2px solid currentColor;
    outline-offset: 3px;
    border-radius: 6px;
  }
`
