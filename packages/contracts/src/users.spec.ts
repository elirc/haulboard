import { changeRoleSchema, inviteUserSchema } from './users';

const customerId = '0b0f3a7e-6a39-4d0b-9c39-0f5a5b8f7e11';
const person = { email: ' New.Person@Fernwood.example ', name: 'New Person' };

describe('inviteUserSchema', () => {
  it('stores emails in one form, so that one person has one login', () => {
    const input = inviteUserSchema.parse({ ...person, role: 'billing' });
    expect(input.email).toBe('new.person@fernwood.example');
  });

  it('needs an account for customers, and refuses one for everybody else', () => {
    const accepts = (input: object) => inviteUserSchema.safeParse({ ...person, ...input }).success;
    expect(accepts({ role: 'customer', customerId })).toBe(true);
    expect(accepts({ role: 'customer' })).toBe(false);
    expect(accepts({ role: 'dispatcher', customerId })).toBe(false);
  });
});

describe('changeRoleSchema', () => {
  it('has no way to turn staff into a customer login', () => {
    expect(changeRoleSchema.safeParse({ role: 'driver' }).success).toBe(true);
    expect(changeRoleSchema.safeParse({ role: 'customer' }).success).toBe(false);
  });
});
