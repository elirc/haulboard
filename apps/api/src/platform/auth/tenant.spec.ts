import { systemContext, type AuthContext } from './auth-context';
import { customerForWrite, scopeToTenant } from './tenant';

const caller = (role: AuthContext['role'], customerId: string | null = null): AuthContext => ({
  kind: 'user',
  actorId: 'user-1',
  role,
  customerId,
});

describe('scopeToTenant', () => {
  it('limits customers to their own account, whatever they ask for', () => {
    const where = scopeToTenant(caller('customer', 'acct-a'), { id: 'x', customerId: 'acct-b' });
    expect(where).toEqual({ id: 'x', customerId: 'acct-a' });
  });

  it('leaves staff and system queries alone', () => {
    expect(scopeToTenant(caller('dispatcher'), { id: 'x' })).toEqual({ id: 'x' });
    expect(scopeToTenant(systemContext('billing'), { id: 'x' })).toEqual({ id: 'x' });
  });

  it('refuses drivers and customers without an account', () => {
    expect(() => scopeToTenant(caller('driver'), {})).toThrow('not allowed');
    expect(() => scopeToTenant(caller('customer'), {})).toThrow('not allowed');
  });
});

describe('customerForWrite', () => {
  it('ignores the account a customer asks for', () => {
    expect(customerForWrite(caller('customer', 'acct-a'), 'acct-b')).toBe('acct-a');
  });

  it('makes staff name the account', () => {
    expect(customerForWrite(caller('dispatcher'), 'acct-b')).toBe('acct-b');
    expect(() => customerForWrite(caller('dispatcher'))).toThrow('Choose a customer account');
  });
});
