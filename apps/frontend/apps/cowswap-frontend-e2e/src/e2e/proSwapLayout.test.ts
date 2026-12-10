describe('Ophis Pro swap layout', () => {
  it('keeps the private swap pair and moves the campaign below the columns on desktop', () => {
    cy.intercept('GET', '**/trade-rewards/campaign', {
      campaignAvailable: true,
      eligibleChainIds: [42161],
    })
    cy.viewport(1440, 900)
    cy.visit('/#/42161/swap/WETH/USDC')
    cy.contains('header button', /^Pro$/).click()
    cy.get('.pro-private').should('be.visible').and('have.attr', 'aria-label', 'Private swap')
    cy.get('.pro-private')
      .should('have.attr', 'href')
      .and('match', /\/private-swap\/.*#\/42161\/swap\/WETH\/USDC$/)
    cy.get('.swap-banners a[href$="/rewards"]').should('be.visible')
    cy.get('.trade-ticket a[href$="/rewards"]').should('not.exist')

    cy.viewport(680, 900)
    cy.get('.swap-banners').should('not.exist')
    cy.get('.trade-ticket a[href$="/rewards"]').should('be.visible')

    cy.viewport(1440, 900)
    cy.contains('header button', /^Lite$/).click()
    cy.get('.pro-private').should('not.be.visible')
    cy.get('.trade-ticket a[href$="/rewards"]').should('be.visible')
  })
})
