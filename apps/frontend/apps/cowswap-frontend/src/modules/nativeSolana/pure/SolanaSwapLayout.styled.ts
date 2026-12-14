import styled from 'styled-components/macro'

import { Amount, Caption, Coin, CoinLetter, Helper, Panel, SmallButton, Swap, TokenButton } from './SwapForm.styled'

export const Layout = styled.div`
  display: contents;
  &[data-solana-layout] {
    --pro-card-shadow: 0 0 0 1px ${({ theme }) => theme.border};
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    background: var(--cow-color-paper);
    border-radius: 24px;
    > * {
      min-width: 0;
    }
    ${Swap} {
      padding: 8px;
      border: 0;
      box-shadow: none;
      align-content: start;
      gap: 8px;
      grid-template-columns: minmax(0, 1fr);
      &[hidden] {
        display: none;
      }
    }
    ${Swap} > div:empty {
      display: none;
    }
    ${Panel} {
      padding: 16px;
      gap: 14px;
    }
    ${Caption} {
      margin: 0;
      font-size: 14px;
      font-weight: 500;
    }
    ${Panel} > ${Helper}[aria-live] {
      justify-content: space-between;
    }
    ${Panel} ${SmallButton} {
      min-height: 34px;
    }
    form > div > ${Helper} {
      padding: 0 8px;
      justify-content: space-between;
    }
    form > div > button {
      border-radius: 13px;
    }
    .swp-live-card {
      border: 0;
      box-shadow: var(--pro-card-shadow);
    }
    .swap-title {
      margin-left: 10px;
      font-size: 16px;
      font-weight: 600;
    }
    > .solana-quote {
      overflow-wrap: anywhere;
      a {
        color: inherit;
      }
      .selected-pair span {
        min-width: 0;
      }
      .selected-pair span > :first-child {
        width: 24px;
        height: 24px;
        flex-shrink: 0;
      }
    }
    > aside {
      min-height: 440px;
    }
  }
  &[data-solana-layout='wide'] {
    grid-template-columns: minmax(0, 1fr) 420px minmax(0, 1fr);
    background: transparent;
    gap: 16px;
    ${Swap} {
      align-content: stretch;
    }
  }
  &[data-solana-layout='tabs'] {
    .swap-title {
      display: none;
    }
    ${Panel} {
      padding: 12px 14px;
      gap: 12px;
    }
    ${Helper} {
      font-size: 12px;
    }
    @media (max-width: 370px) {
      ${Panel} {
        padding-inline: 10px;
      }
      ${Amount} {
        min-width: 54px;
        flex-basis: 54px;
      }
      ${SmallButton} {
        padding-inline: 6px;
        font-size: 12px;
      }
      ${TokenButton} {
        font-size: 15px;
        gap: 5px;
      }
      form > div > ${Helper} {
        padding-inline: 2px;
        gap: 4px;
      }
    }
  }
`

export const Views = styled.div`
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  padding: 6px;
  button {
    background: none;
    color: ${({ theme }) => theme.text4};
    font: inherit;
    font-size: 14px;
    cursor: pointer;
    min-height: 44px;
    border: 0;
    &[aria-pressed='true'] {
      font-weight: 600;
      color: inherit;
      text-decoration: underline 2px;
      text-underline-offset: 7px;
    }
  }
`

export const PairIcons = styled.span`
  display: inline-flex;
  vertical-align: middle;
  margin-right: 6px;
  > * {
    width: 21px;
    height: 21px;
  }
  > * + * {
    margin-left: -6px;
  }
`

export const Details = styled.aside`
  display: flex;
  flex-direction: column;
  background: var(--cow-color-paper);
  padding: 8px;
  border-radius: 24px;
  font-size: 14px;
  line-height: 1.35;
  overflow-wrap: anywhere;
  gap: 6px;
  header {
    padding: 10px;
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    img {
      filter: ${({ theme }) => (theme.darkMode ? 'none' : 'brightness(0)')};
    }
  }
  h2 {
    font-size: 16px;
    margin: 0;
    font-weight: 600;
  }
  small {
    display: block;
    color: ${({ theme }) => theme.text4};
    font-size: 13px;
    font-weight: 400;
  }
  > section,
  dl {
    display: flex;
    flex-direction: column;
    justify-content: space-evenly;
    flex: 1;
    margin: 0;
    box-shadow: var(--pro-card-shadow);
    border-radius: 18px;
    padding: 0 clamp(12px, 1.4vw, 20px);
    > div {
      flex: 1;
      display: flex;
      align-items: center;
      gap: 12px;
      padding: 16px 0;
      + div {
        border-top: 1px solid ${({ theme }) => theme.border};
      }
    }
  }
`

export const Overview = styled.section`
  ${Coin},${CoinLetter} {
    width: 42px;
    height: 42px;
  }
  strong {
    font-weight: 600;
    font-size: 19px;
  }
  > div > :nth-child(3) {
    margin-left: auto;
    text-align: right;
    max-width: 45%;
  }
  > div + div {
    font-variant-numeric: tabular-nums;
    flex-direction: column;
    align-items: flex-start;
    justify-content: center;
    gap: 4px;
    strong {
      font-size: 32px;
    }
  }
`

export const Stats = styled.dl`
  div {
    justify-content: space-between;
  }
  dd {
    font-size: 17px;
    font-weight: 550;
    margin: 0;
    text-align: right;
  }
  small {
    margin-top: 4px;
  }
`
