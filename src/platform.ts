// En qué sistema corre Telar, para lo poco que cambia de uno a otro.
export const OS = navigator.userAgent.includes("Windows") ? "windows" : navigator.userAgent.includes("Mac") ? "mac" : "linux";
export const WINDOWS = OS === "windows";
