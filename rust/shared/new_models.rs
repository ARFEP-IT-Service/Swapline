// Neue Claude-Modelle, die das installierte Claude Code noch nicht in seiner Liste hat (der Kanal „stable“ hinkt etwa eine
// Woche hinterher), aber per vollständiger ID schon startet. Sobald Claude Code sie selbst meldet, ändert sich nichts mehr.
// Gemeinsam für Swapline Desktop und Swapline Server (per #[path] eingebunden).
use serde_json::{Value, json};

// (ID, Anzeigename, Vorgänger: nur wenn dieser gemeldet wird, hat das Konto diese Modellreihe)
const NEW: [(&str, &str, &str); 2] = [("claude-opus-5-6", "Opus 5.6", "claude-opus-5-5"), ("claude-sonnet-5-6", "Sonnet 5.6", "claude-sonnet-5-5")];

pub fn add_new_models(models: &mut Vec<Value>) {
    for (id, name, prev) in NEW {
        // „claude-…[1m]“ (langer Kontext) zählt als dasselbe Modell
        let is = |m: &Value, id: &str| ["value", "resolvedModel"].iter().any(|k| m[*k].as_str().map(|v| v.trim_end_matches("[1m]") == id).unwrap_or(false));
        if models.iter().any(|m| is(m, id)) { continue; }
        let Some(i) = models.iter().position(|m| m["value"] != "default" && is(m, prev)) else { continue };
        // Eigenschaften (Aufwandsstufen, Beschreibung) vom Vorgänger; der rückt zu den weiteren Modellen
        let mut new = models[i].clone();
        new["value"] = json!(id); new["resolvedModel"] = json!(id); new["displayName"] = json!(name);
        if let Some(d) = new["description"].as_str() { new["description"] = json!(d.replace(" 5.5", " 5.6")); }
        let mut old = std::mem::replace(&mut models[i], new);
        old["overflow"] = json!(true);
        let end = models.iter().position(|m| m["overflow"] == true).unwrap_or(models.len());
        models.insert(end, old);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn names(m: &[Value]) -> Vec<&str> { m.iter().map(|x| x["value"].as_str().unwrap()).collect() }
    #[test] fn adds_missing_and_keeps_reported() {
        let m = |v: &str, r: &str| json!({ "value": v, "resolvedModel": r, "displayName": v, "supportsEffort": true, "supportedEffortLevels": ["low", "max"] });
        let mut l = vec![m("default", "claude-opus-5-5"), m("opus", "claude-opus-5-5"), m("fable", "claude-fable-5-2"), m("sonnet", "claude-sonnet-5-5"), m("haiku", "claude-haiku-5-5"),
            json!({ "value": "claude-opus-5", "overflow": true })];
        add_new_models(&mut l);
        assert_eq!(names(&l), ["default", "claude-opus-5-6", "fable", "claude-sonnet-5-6", "haiku", "sonnet", "opus", "claude-opus-5"]);
        assert_eq!(l[1]["supportedEffortLevels"], json!(["low", "max"]));
        let before = l.clone(); add_new_models(&mut l); assert_eq!(l, before);
        // Claude Code kennt 5.6 schon: nichts doppelt
        let mut k = vec![m("opus", "claude-opus-5-6"), m("claude-opus-5-5", "claude-opus-5-5")]; let b = k.clone();
        add_new_models(&mut k); assert_eq!(k, b);
        let mut o = vec![json!({ "value": "opus", "resolvedModel": "claude-opus-5-5[1m]", "description": "Opus 5.5 · x" })];
        add_new_models(&mut o); assert_eq!((names(&o), o[0]["description"].as_str()), (vec!["claude-opus-5-6", "opus"], Some("Opus 5.6 · x")));
        // Konto ohne diese Reihe
        let mut n = vec![m("haiku", "claude-haiku-5-5")]; add_new_models(&mut n); assert_eq!(n.len(), 1);
    }
}
