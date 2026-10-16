package util

import (
	"bytes"
	"encoding/json"
)

// MarshalJSONUnescaped serialises the given value into JSON like json.Marshal() does, but without escaping HTML
// characters, which would make each of them take six bytes instead of one
func MarshalJSONUnescaped(v any) ([]byte, error) {
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(v); err != nil {
		return nil, err
	}
	return bytes.TrimSuffix(buf.Bytes(), []byte("\n")), nil
}

// MapJSONStrings returns a copy of the given parsed JSON value (made of plain maps, slices, and scalars), with every
// object key passed through fKey, and every string value through fVal. A nil function leaves its strings as they are
func MapJSONStrings(v any, fKey, fVal func(string) string) any {
	switch x := v.(type) {
	case string:
		if fVal != nil {
			return fVal(x)
		}
	case map[string]any:
		r := make(map[string]any, len(x))
		for k, xv := range x {
			if fKey != nil {
				k = fKey(k)
			}
			r[k] = MapJSONStrings(xv, fKey, fVal)
		}
		return r
	case []any:
		r := make([]any, len(x))
		for i, xv := range x {
			r[i] = MapJSONStrings(xv, fKey, fVal)
		}
		return r
	}
	return v
}
