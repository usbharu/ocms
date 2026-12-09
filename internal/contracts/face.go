package contracts

const (
	FaceModel    = "deepghs/anime_face_detection"
	FaceRevision = "784dc4c0bb692351ddcdbe6131a050b17d3025d5"
)

type Face struct {
	X     float64 `json:"x"`
	Y     float64 `json:"y"`
	W     float64 `json:"w"`
	H     float64 `json:"h"`
	Score float64 `json:"score"`
}

type FaceResult struct {
	Faces    []Face `json:"faces"`
	Model    string `json:"model_id"`
	Revision string `json:"model_revision"`
}
