import { bridgeCode, bridgeDelegate } from './bridgeWallet'

const owner = '0x1111111111111111111111111111111111111111'
const delegate = '0x2222222222222222222222222222222222222222'
const designation = '0xef0100' + delegate.slice(2)
const job = { owner, source: 1, destination: 42161 }
function reader(sender: unknown, recipient: unknown, implementation = '0x6000') {
  return (id: number) => ({
    getChainId: jest.fn().mockResolvedValue(id),
    request: jest
      .fn()
      .mockResolvedValueOnce(id === job.source ? sender : recipient)
      .mockResolvedValue(implementation),
  })
}

it('accepts empty code and a deployed delegation only for token delivery to the same owner', async () => {
  await expect(bridgeDelegate(reader('0x', '0x'), job, false)).resolves.toBeUndefined()
  await expect(bridgeDelegate(reader('0x', designation), job, true)).resolves.toBe(delegate)
  await expect(bridgeDelegate(reader('0x', designation), job, false)).rejects.toThrow()
  await expect(bridgeDelegate(reader(designation, '0x'), job, true)).rejects.toThrow()
  await expect(bridgeDelegate(reader('0x', designation, '0x'), job, true)).rejects.toThrow()
  await expect(bridgeDelegate(reader('0x', designation, designation), job, true)).rejects.toThrow()
})

it.each([null, undefined, '0x0', '0x1234', '0xef0100', '0xef0100' + '0'.repeat(40), designation + '00'])(
  'rejects invalid destination wallet code %s',
  async (recipient) => {
    await expect(bridgeDelegate(reader('0x', recipient), job, true)).rejects.toThrow()
  },
)

it('fails closed on a mismatched chain or an unavailable RPC', async () => {
  const client = reader('0x', '0x')(1)
  await expect(bridgeCode(client, 42161, owner)).rejects.toThrow()
  client.request.mockRejectedValueOnce(new Error('429'))
  await expect(bridgeCode(client, 1, owner)).rejects.toThrow('429')
  expect(client.request).toHaveBeenLastCalledWith({ method: 'eth_getCode', params: [owner, 'latest'] })
})
