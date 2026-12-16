package persistence

import (
	"reflect"
	"testing"
)

func TestDatabase_parseMetadata(t *testing.T) {
	tests := []struct {
		name    string
		text    string
		want    map[string]string
		wantErr bool
	}{
		{"empty                          ", "", map[string]string{}, false},
		{"linebreaks                     ", "\n\n\n\n\n\n\n", map[string]string{}, false},
		{"linebreaks + whitespace        ", "\n\t\n  \n\t\t \n    \n\t", map[string]string{}, false},
		{"1-line comment                 ", "--", map[string]string{}, false},
		{"1-line non-comment             ", "foo", map[string]string{}, false},
		{"1-line meta                    ", "--@meta foo=bar", map[string]string{"foo": "bar"}, false},
		{"1-line empty meta              ", "--@meta", nil, true},
		{"1-line empty meta + whitespace ", "--  \t\t@meta  \t\t", nil, true},
		{"1-line non-meta                ", "--@metamorphose", map[string]string{}, false},
		{"1-line meta invalid            ", "--@meta morphose", nil, true},
		{"1-line meta + whitespace       ", "-- \t\t@meta     \t   foo \t=   bar\t\t  ", map[string]string{"foo": "bar"}, false},
		{"2-line comment                 ", "--\n--foo", map[string]string{}, false},
		{"2-line non-comment             ", "foo\nbar", map[string]string{}, false},
		{"2-line non-comment, trailing LF", "foo\nbar", map[string]string{}, false},
		{"2-line non-meta                ", "--@metamorphose\n--@metamphetamine", map[string]string{}, false},
		{"2-line meta invalid            ", "--@meta morphose\n@meta k=v", nil, true},
		{"multiline mixed                ", "--foo\n--bar\nbax\nbuzz\n", map[string]string{}, false},
		{"multiline meta + invalid name  ", "--@meta foo=1\n-- @meta bar-25=4\n", nil, true},
		{"multiline meta + missing value ", "--@meta foo=1\n-- @meta bar=\n", nil, true},
		{"multiline meta                 ", "--@meta   foo =14 \n--  @meta bar_25 =\twhat_ever-42+897~{}!@  \t \n--\n--meta comment\n\nbax\nbuzz\n", map[string]string{"foo": "14", "bar_25": "what_ever-42+897~{}!@"}, false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			db := &Database{}
			if got, err := db.parseMetadata([]byte(tt.text)); (err != nil) != tt.wantErr {
				t.Errorf("parseMetadata() error = %v, want error = %v", err, tt.wantErr)
			} else if err == nil && !reflect.DeepEqual(got, tt.want) {
				t.Errorf("parseMetadata() got = %v, want %v", got, tt.want)
			}
		})
	}
}

func TestDatabase_JSONText(t *testing.T) {
	tests := []struct {
		dialect dbDialect
		want    string
	}{
		{dbPostgres, `SELECT * FROM "t" WHERE ((details->>'method') = 'sso')`},
		{dbSQLite3, "SELECT * FROM `t` WHERE (json_extract(details, '$.method') = 'sso')"},
	}
	for _, tt := range tests {
		t.Run(string(tt.dialect), func(t *testing.T) {
			db := &Database{dialect: tt.dialect}
			got, _, err := tt.dialect.dialectWrapper().From("t").Where(db.JSONText("details", "method").Eq("sso")).ToSQL()
			if err != nil {
				t.Fatalf("ToSQL() error = %v", err)
			}
			if got != tt.want {
				t.Errorf("got %s, want %s", got, tt.want)
			}
		})
	}
}

func Test_isPostgresSupported(t *testing.T) {
	tests := []struct {
		name       string
		versionNum int
		want       bool
	}{
		{"9.6.24", 90624, false},
		{"10.23 ", 100023, false},
		{"13.23 ", 130023, false},
		{"14.0  ", 140000, true},
		{"14.25 ", 140025, true},
		{"19.0  ", 190000, true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := isPostgresSupported(tt.versionNum); got != tt.want {
				t.Errorf("isPostgresSupported(%d) = %v, want %v", tt.versionNum, got, tt.want)
			}
		})
	}
}
