import { CompoundCard } from "./CompoundCard";
import { DefaultCard } from "./DefaultCard";

export function getCardComponent(kind: string, hasChildren = false) {
  return hasChildren || kind === "module-group" ? CompoundCard : DefaultCard;
}

export { DefaultCard };
