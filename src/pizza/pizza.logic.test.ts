import { describe, expect, it } from '@jest/globals';
import { estaAgotada } from './pizza.logic.js';

describe('estaAgotada', () => {
  it('no está agotada si cada ingrediente alcanza para una unidad', () => {
    expect(estaAgotada([
      { cantidad: 0.3, ingrediente: { stock: 0.3 } },
      { cantidad: 1, ingrediente: { stock: 5 } },
    ])).toBe(false);
  });

  it('está agotada si falta uno solo de los ingredientes', () => {
    expect(estaAgotada([
      { cantidad: 0.3, ingrediente: { stock: 10 } },
      { cantidad: 1, ingrediente: { stock: 0.5 } },
    ])).toBe(true);
  });

  it('una pizza sin receta no se puede vender', () => {
    expect(estaAgotada([])).toBe(true);
  });
});
