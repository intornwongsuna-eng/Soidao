import { sha256 } from './sha256';
export const hashPin = (pin: string) => sha256('kvk-soi-dao/pin/v1:' + pin);
