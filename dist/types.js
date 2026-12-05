export const VALID_STATUSES = [
    "新发现",
    "待看",
    "重点",
    "已看",
    "淘汰",
];
export class RentError extends Error {
    code;
    constructor(code, message) {
        super(message);
        this.name = "RentError";
        this.code = code;
    }
}
