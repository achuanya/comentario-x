package util

import (
	"encoding/json"
	"reflect"
	"strings"
	"testing"
)

func TestMarshalJSONUnescaped(t *testing.T) {
	tests := []struct {
		name    string
		v       any
		want    string
		wantErr bool
	}{
		{"HTML unescaped", map[string]any{"a": "<b>&"}, `{"a":"<b>&"}`, false},
		{"no newline    ", []int{1}, `[1]`, false},
		{"null          ", nil, `null`, false},
		{"unmarshallable", func() {}, "", true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := MarshalJSONUnescaped(tt.v)
			if (err != nil) != tt.wantErr {
				t.Fatalf("MarshalJSONUnescaped() error = %v, wantErr %v", err, tt.wantErr)
			}
			if string(got) != tt.want {
				t.Errorf("MarshalJSONUnescaped() = %q, want %q", got, tt.want)
			}
		})
	}
}

func TestMapJSONStrings(t *testing.T) {
	v := map[string]any{"k": []any{"ab", map[string]any{"n": json.Number("1"), "s": "cd", "b": true, "z": nil}}}
	tests := []struct {
		name       string
		fKey, fVal func(string) string
		want       any
	}{
		{"none  ", nil, nil, v},
		{"values", nil, strings.ToUpper, map[string]any{"k": []any{"AB", map[string]any{"n": json.Number("1"), "s": "CD", "b": true, "z": nil}}}},
		{"keys  ", strings.ToUpper, nil, map[string]any{"K": []any{"ab", map[string]any{"N": json.Number("1"), "S": "cd", "B": true, "Z": nil}}}},
		{"both  ", strings.ToUpper, strings.ToUpper, map[string]any{"K": []any{"AB", map[string]any{"N": json.Number("1"), "S": "CD", "B": true, "Z": nil}}}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := MapJSONStrings(v, tt.fKey, tt.fVal); !reflect.DeepEqual(got, tt.want) {
				t.Errorf("MapJSONStrings() = %#v, want %#v", got, tt.want)
			}
		})
	}

	// The original is left intact
	if s := v["k"].([]any)[0]; s != "ab" {
		t.Errorf("original value changed to %q", s)
	}
}
