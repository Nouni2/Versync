/* SPDX-License-Identifier: MIT */
'use strict';

function property(text, keys) {
    const whitespace = offset => {
        while (/\s/.test(text[offset] || '') && offset < text.length) offset++;
        return offset;
    };
    function stringEnd(offset) {
        for (let cursor = offset + 1; cursor < text.length; cursor++) {
            if (text[cursor] === '\\') cursor++;
            else if (text[cursor] === '"') return cursor + 1;
        }
        throw new Error('Unterminated JSON string.');
    }
    function valueEnd(offset) {
        if (text[offset] === '"') return stringEnd(offset);
        if (text[offset] === '{' || text[offset] === '[') {
            let depth = 1, cursor = offset + 1;
            while (depth && cursor < text.length) {
                if (text[cursor] === '"') cursor = stringEnd(cursor);
                else {
                    if (text[cursor] === '{' || text[cursor] === '[') depth++;
                    else if (text[cursor] === '}' || text[cursor] === ']') depth--;
                    cursor++;
                }
            }
            return cursor;
        }
        let cursor = offset;
        while (cursor < text.length && !/[\s,}\]]/.test(text[cursor])) cursor++;
        return cursor;
    }
    // itemStart includes the property name; start and end enclose only the value. Numeric keys select array items.
    let start = whitespace(0), end = text.length, itemStart = start;
    for (const key of keys) {
        const list = typeof key === 'number';
        if (text[start] !== (list ? '[' : '{')) throw new Error(`Missing JSON property: ${keys.join('.')}.`);
        let cursor = whitespace(start + 1), index = 0, found;
        while (cursor < end && text[cursor] !== (list ? ']' : '}')) {
            const position = cursor;
            let name = index++;
            if (!list) {
                const keyEnd = stringEnd(cursor);
                name = JSON.parse(text.slice(cursor, keyEnd));
                cursor = whitespace(whitespace(keyEnd) + 1);
            }
            const valueStop = valueEnd(cursor);
            if (name === key) found = { itemStart: position, start: cursor, end: valueStop };
            cursor = whitespace(valueStop);
            if (text[cursor] === ',') cursor = whitespace(cursor + 1);
        }
        if (!found) throw new Error(`Missing JSON property: ${keys.join('.')}.`);
        ({ itemStart, start, end } = found);
    }
    return { itemStart, start, end, value: JSON.parse(text.slice(start, end)) };
}

module.exports = { property };
