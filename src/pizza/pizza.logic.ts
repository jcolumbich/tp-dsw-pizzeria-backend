export interface IngredienteDeReceta {
  cantidad: number;
  ingrediente: { stock: number };
}

/** Una pizza está agotada si no tiene receta o si algún ingrediente no alcanza para una unidad. */
export function estaAgotada(receta: IngredienteDeReceta[]): boolean {
  return receta.length === 0 ||
    receta.some(({ cantidad, ingrediente }) => ingrediente.stock < cantidad);
}
