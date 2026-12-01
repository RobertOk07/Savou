# Retail label regression images

These are camera-preview crops supplied from physical acceptance at 361. They are
not the original camera payloads. The paired JSON files retain only OCR line text,
confidence and geometry returned by live Oracle Document Understanding on the
stored crop.

| Case | Printed readings | Safe client outcome |
|---|---|---|
| TV | TQ85Q7FAAU, 162 SDR and 279 HDR kWh/1000h | Direct SDR estimate with the separate HDR reading |
| Washer-dryer, both views | Wash and dry 326 kWh/100 cycles, 5 kg, 80 L/cycle. Wash only 44 kWh/100 cycles, 9 kg, 50 L/cycle. | Recapture. No default programme or automatic consumption from these captures. |

The TV model and figures were cross-checked with the
[Samsung specification sheet](https://images.samsung.com/is/content/samsung/p6/common/energylabel/common-energylabel-tq85q7faauxxc-productfiche.pdf).
The dual-column direction follows [Annex III of Regulation 2019/2014](https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX%3A32019R2014).
The washer-dryer model code is illegible in the supplied previews and has not been assigned.

This handoff retains the OCR geometry fixtures. The underlying acceptance images are outside the archive.
