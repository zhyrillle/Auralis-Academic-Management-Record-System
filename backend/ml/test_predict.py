import math
import json
from pathlib import Path
import subprocess
import sys
import unittest
import pandas as pd
from predict import load_model, predict


class ModelWorkerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.bundle, cls.metadata = load_model()

    def record(self):
        return dict(ww_pct=80, pt_pct=80, qa_pct=75, previous_final_grade=80,
                    phil_iri_literal_pct=None, phil_iri_inferential_pct=None,
                    phil_iri_critical_pct=None, absence_rate=None)

    def test_same_saved_pipeline_with_missing_values(self):
        record = self.record()
        result = predict(self.bundle, self.metadata, [record])
        frame = pd.DataFrame([record], columns=self.bundle['features']).astype(float)
        expected = self.bundle['pipeline'].predict_proba(frame)[0, 1]
        self.assertTrue(math.isclose(result['predictions'][0]['score'], expected, abs_tol=1e-12))
        self.assertEqual(result['threshold'], 0.35)
        self.assertEqual(result['predictions'][0]['predictedAtRisk'], bool(expected >= 0.35))
        expected_band = 'low' if expected < 0.35 else 'medium' if expected < 0.70 else 'high'
        self.assertEqual(result['predictions'][0]['riskLevel'], expected_band)

    def test_empty_batch_checks_model_without_inventing_rows(self):
        self.assertEqual(predict(self.bundle, self.metadata, [])['predictions'], [])

    def test_reusable_worker_keeps_scores_and_recovers_after_invalid_input(self):
        messages = [dict(id=1, records=[self.record()]), dict(id=2, records=[{}]),
                    dict(id=3, records=[self.record()])]
        output = subprocess.run([sys.executable, str(Path(__file__).with_name('predict.py')), '--serve'],
                                input=''.join(json.dumps(row) + '\n' for row in messages),
                                text=True, capture_output=True, check=True, timeout=60)
        first, invalid, last = [json.loads(line) for line in output.stdout.splitlines()]
        self.assertEqual([first['id'], invalid['id'], last['id']], [1, 2, 3])
        expected = predict(self.bundle, self.metadata, [self.record()])
        for result in (first, last):
            actual, reference = result['predictions'][0], expected['predictions'][0]
            self.assertTrue(math.isclose(actual['score'], reference['score'], abs_tol=1e-12))
            self.assertEqual(actual['riskLevel'], reference['riskLevel'])
            self.assertEqual(actual['predictedAtRisk'], reference['predictedAtRisk'])
        self.assertIn('error', invalid)

    def test_recorded_absence_rates_pass_through_and_only_missing_rate_is_imputed(self):
        records = [{**self.record(), 'absence_rate': value} for value in (0, 0.05, 1, None)]
        frame = pd.DataFrame(records, columns=self.bundle['features']).astype(float)
        imputer = next(step for _, step in self.bundle['pipeline'].steps if hasattr(step, 'statistics_'))
        transformed = pd.DataFrame(imputer.transform(frame))
        index = self.bundle['features'].index('absence_rate')
        self.assertEqual(transformed.iloc[:3, index].tolist(), [0, 0.05, 1])
        self.assertEqual(transformed.iloc[3, index], imputer.statistics_[index])
        result = predict(self.bundle, self.metadata, records)
        expected = self.bundle['pipeline'].predict_proba(frame)[:, 1]
        for row, score in zip(result['predictions'], expected):
            self.assertTrue(math.isclose(row['score'], score, abs_tol=1e-12))

    def test_invalid_and_inconsistent_inputs_fail(self):
        for changes in ({'ww_pct': None}, {'qa_pct': 101}, {'absence_rate': 25},
                        {'phil_iri_literal_pct': 50}, {'pt_pct': float('inf')}):
            record = {**self.record(), **changes}
            with self.assertRaises(ValueError):
                predict(self.bundle, self.metadata, [record])

    def test_legacy_task_counts_and_unavailable_flag_are_rejected(self):
        for extra in ({'ww_task_count': 8}, {'phil_iri_unavailable': 0}):
            with self.assertRaises(ValueError):
                predict(self.bundle, self.metadata, [{**self.record(), **extra}])


if __name__ == '__main__':
    unittest.main()
