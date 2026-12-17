import assert from "node:assert/strict";
import { test } from "node:test";
import { total } from "../src/total.js";

test("an empty order costs nothing", () => assert.equal(total([]), 0));
test("one item", () => assert.equal(total([{ price: 4, quantity: 2 }]), 8));
test("two items", () => assert.equal(total([{ price: 4, quantity: 2 }, { price: 1, quantity: 3 }]), 11));
