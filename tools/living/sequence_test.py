import unittest

import torch

import sequence as s


class SequenceTest(unittest.TestCase):
    def setUp(self):
        torch.manual_seed(6)
        self.vectors = {k: torch.randn(1024) for k in "abc"}
        self.whole = torch.randn(1, 1054)
        self.row = dict(messages=["a", "b"], state=dict(objects=[
            dict(id="1", name="c", status="open", scenario="order")], replyTo="1"))

    def test_no_labels_in_inputs(self):
        x = s.sequences([self.row], self.whole, self.vectors)
        y = s.sequences([dict(self.row, expected={"action":"update"}, tags=["joke"],
                              author="hidden")], self.whole, self.vectors)
        torch.testing.assert_close(x, y)
        torch.testing.assert_close(x[0,1,:1024], self.vectors["b"])
        self.assertEqual(x[0,3,-4:].tolist(), [11,2,1,1])

    def test_padding_and_shape(self):
        net = s.Encoder().eval()
        x = s.sequences([self.row], self.whole, self.vectors)
        pad = torch.zeros(1,3,x.size(2))
        pad[:,:,:1024] = 50
        with torch.no_grad():
            self.assertEqual(net(x).shape, (1,10))
            torch.testing.assert_close(net(x), net(torch.cat([x,pad],dim=1)), atol=1e-5,rtol=1e-5)

    def test_history_window_and_empty_state(self):
        x = s.sequences([dict(messages=["a"]*12)], self.whole, self.vectors)
        self.assertEqual(x.shape, (1,10,1058))
        self.assertEqual(int(x[0,-1,-4]),10)

    def test_target_guard(self):
        self.assertEqual(s.b.target(self.row,"order"),"1")
        self.row["state"]["objects"][0]["status"]="locked"
        self.assertIsNone(s.b.target(self.row,"order"))


if __name__ == "__main__":
    unittest.main()
