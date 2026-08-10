import{describe,expect,it}from'vitest';import{BUYING_ROLES}from'../index.js';describe('buying committee contracts',()=>{it('defines all required roles',()=>expect(BUYING_ROLES).toHaveLength(6))})
